import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { redact } from '../security/redact';
import { realPath } from '../security/paths';
import { clip } from '../services/text';
import { split } from '../services/projectindex';
import { words } from '../memory/store';
import { access } from './filesystem';
import { confirm, fail, ok, type Tool } from './types';

export async function readPdf(file: string): Promise<{ pages: string[] }> {
  const { extractText, getDocumentProxy } = await import('unpdf');
  const pdf = await getDocumentProxy(new Uint8Array(fs.readFileSync(file)));
  const { text } = await extractText(pdf, { mergePages: false });
  return { pages: text };
}

export const dataTools: Tool[] = [
  {
    name: 'search_project', description: 'Find the parts of this project that belong to a topic, best first. Describe it in a few words, such as "where are users logged in". Faster than reading files one by one. For an exact text use search_files.', readOnly: true, hidden: (_s, c) => !c?.projectId,
    parameters: { type: 'object', properties: { query: { type: 'string', description: 'A few words about the topic' } }, required: ['query'] },
    title: (a) => `Search the project for "${a.query}"`,
    run: async (a, ctx) => {
      const p = ctx.services.db.project(ctx.conversation.projectId); if (!p) return fail('This conversation does not belong to a project. Use search_files.');
      const root = realPath(p.path); const s = await ctx.services.index.update(p.id, root); const hits = ctx.services.index.search(p.id, String(a.query ?? ''), 8);
      const out = hits.flatMap((h) => {
        let lines: string[]; try { lines = fs.readFileSync(path.join(root, h.path), 'utf8').split(/\r?\n/).slice(h.from - 1, h.to); } catch { return []; }
        // The lines that contain the words say more than the first lines of the part.
        const w = new Set(words(`${a.query} ${split(String(a.query))}`)); const score = (l: string) => words(split(l)).filter((x) => w.has(x)).length; const best = lines.map((l, i) => ({ l, i, s: score(l) })).filter((x) => x.s && x.l.trim()).sort((x, y) => y.s - x.s || x.i - y.i).slice(0, 4).sort((x, y) => x.i - y.i);
        const shown = path.relative(realPath(ctx.conversation.workspace), path.join(root, h.path)).replace(/\\/g, '/');
        return [`${shown} lines ${h.from}-${h.to}\n${(best.length ? best : lines.slice(0, 2).map((l, i) => ({ l, i }))).map((x) => `  ${h.from + x.i}: ${clip(x.l.trim(), 160)}`).join('\n')}`];
      });
      return ok(`${redact(out.join('\n')) || 'Nothing in the project matches.'}${s.complete ? '' : '\n[The project is very large, so not every file is included yet.]'}`, `${out.length} ${out.length === 1 ? 'place' : 'places'}`);
    },
  },
  {
    name: 'read_document', description: 'Read the text of a PDF file, a few pages at a time.', readOnly: true,
    parameters: { type: 'object', properties: { path: { type: 'string', description: 'PDF file' }, from_page: { type: 'integer', description: 'First page, default 1' } }, required: ['path'] },
    title: (a) => `Read ${a.path}`,
    run: async (a, ctx) => {
      const r = await access(ctx, a.path, 'read', 'read_document');
      if (r.error !== undefined) return fail(r.error);
      if (!fs.existsSync(r.path)) return fail(`${a.path} does not exist.`);
      if (path.extname(r.path).toLowerCase() !== '.pdf') return fail('Only PDF files are supported. For Word or Excel files, use a Python script with python-docx or openpyxl.');
      const { pages } = await readPdf(r.path);
      const from = Math.max(1, Number(a.from_page) || 1); let out = ''; let p = from;
      while (p <= pages.length && (p === from || out.length + pages[p - 1].length < 14000)) { out += `\n--- page ${p} ---\n${clip(pages[p - 1], 14000)}`; p++; }
      if (!pages.join('').trim()) return fail('This PDF has no text. It is probably a scan, and reading scans is not supported.');
      return ok(`${path.basename(r.path)}, ${pages.length} pages${redact(out)}${p <= pages.length ? `\n[continue with from_page ${p}]` : ''}`, `pages ${from}-${p - 1} of ${pages.length}`);
    },
  },
  {
    name: 'sqlite_query', description: 'Run one SQL statement on a SQLite database file. Leave sql out to see the tables.',
    parameters: { type: 'object', properties: { path: { type: 'string', description: 'Database file' }, sql: { type: 'string', description: 'One SQL statement' } }, required: ['path'] },
    title: (a) => `Query ${a.path}`,
    run: async (a, ctx) => {
      const sql = String(a.sql ?? '').trim(); const reads = !sql || (/^(select|explain|values)\b/i.test(sql) || /^pragma\s+\w+(\s*\([^)]*\))?\s*;?$/i.test(sql));
      const r = await access(ctx, a.path, reads ? 'read' : 'write', 'sqlite_query');
      if (r.error !== undefined) return fail(r.error);
      const exists = fs.existsSync(r.path);
      if (reads && !exists) return fail(`${a.path} does not exist.`);
      if (/\b(attach|load_extension)\b/i.test(sql)) return fail('ATTACH and load_extension are not allowed.');
      if (/\b(drop|delete|truncate|alter|update|replace)\b/i.test(sql) && !ctx.state.created.has(r.path.toLowerCase())) {
        const no = await confirm(ctx, { tool: 'sqlite_query', title: 'Change data in a database', detail: `${r.path}\n${clip(sql, 1500)}`, reasons: ['This can overwrite or remove existing data and cannot be undone.'], risk: 'danger', rule: null });
        if (no) return fail(no);
      }
      const db = new DatabaseSync(r.path, { readOnly: reads });
      try {
        if (!sql) return ok((db.prepare("SELECT sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%'").all() as { sql: string }[]).map((x) => x.sql).join(';\n') || 'The database has no tables.');
        const st = db.prepare(sql);
        if (reads) {
          const rows = st.all() as Record<string, unknown>[];
          return ok(`${rows.length} rows\n${redact(rows.slice(0, 100).map((x) => clip(JSON.stringify(x, (_k, v) => (typeof v === 'bigint' ? String(v) : v)), 500)).join('\n'))}${rows.length > 100 ? `\n[${rows.length - 100} more rows]` : ''}`, `${rows.length} rows`);
        }
        const res = st.run();
        if (!exists) ctx.state.created.add(r.path.toLowerCase());
        return ok(`Done. ${res.changes} rows changed.`, `${res.changes} rows changed`);
      } catch (e) { return fail((e as Error).message); } finally { db.close(); }
    },
  },
];
