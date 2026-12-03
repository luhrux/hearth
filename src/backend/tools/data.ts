import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { redact } from '../security/redact';
import { clip } from '../services/text';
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
