import fs from 'node:fs';
import path from 'node:path';
import { fold } from '../platform/os';
import { redact } from '../security/redact';
import { isOwn, OWN } from '../security/own';
import { isInside, isSensitive, isSystemPath, realPath, resolvePath } from '../security/paths';
import { clip } from '../services/text';
import { hashOf } from './history';
import { confirm, fail, ok, type Tool, type ToolContext } from './types';

const SKIP = new Set(['node_modules', '.git', '.venv', 'venv', '__pycache__', 'dist', 'build', 'out', 'target', 'bin', 'obj', '.next', '.vite', 'coverage', '.idea', '.vs', '.pytest_cache', '.mypy_cache']);
const key = fold;
const isBinary = (b: Buffer) => b.subarray(0, 8000).includes(0);

export function show(p: string, ctx: { conversation: { workspace: string } }) {
  const ws = realPath(ctx.conversation.workspace);
  return isInside(p, ws) ? path.relative(ws, p).replace(/\\/g, '/') || '.' : p;
}

type Access = { path: string; error?: undefined } | { path?: undefined; error: string };

/** Decides whether a path may be used. Returns the real path, or the reason it may not. */
export async function access(ctx: ToolContext, input: unknown, need: 'read' | 'write', tool: string): Promise<Access> {
  let p: string;
  try { p = resolvePath(input, ctx.conversation.workspace); } catch (e) { return { error: (e as Error).message }; }
  const inside = ctx.roots.some((r) => isInside(p, realPath(r)));
  const { mode } = ctx.conversation;
  // Long outputs and attached files are the only things in Hearth's folder that are meant for the assistant.
  if (isOwn(p, ctx.services.dataDir, ctx.roots) && !(need === 'read' && ctx.state.grantedFiles.has(key(p)))) { ctx.decisions.push('blocked'); return { error: `Not allowed: ${OWN}` }; }
  if (need === 'write') {
    if (mode === 'readonly') return { error: 'Read-only mode is on, so files cannot be changed. Tell the user what you would change.' };
    if (!inside && isSystemPath(p)) return { error: `${p} belongs to the system or an installed program and is never changed.` };
    if (/[\\/]\.git([\\/]|$)/i.test(p)) return { error: 'Files inside .git are only changed by git itself.' };
  }
  if (isSensitive(p) && !ctx.state.created.has(key(p)) && !ctx.state.grantedFiles.has(key(p))) {
    const no = await confirm(ctx, {
      tool, title: `${need === 'read' ? 'Read' : 'Change'} a file that usually holds credentials`, detail: p,
      reasons: ['Passwords or keys may be stored here. Known credential formats are hidden from the model.'], risk: 'danger', rule: null,
    });
    return no ? { error: no } : { path: p };
  }
  // A file the user attached may be read, but attaching is not permission to change it.
  if (!inside && !(need === 'read' && ctx.state.grantedFiles.has(key(p)))) {
    const isDir = fs.existsSync(p) && fs.statSync(p).isDirectory();
    const no = await confirm(ctx, {
      tool, title: `${need === 'read' ? 'Read' : 'Change'} something outside the workspace`, detail: p,
      reasons: [`The workspace is ${ctx.conversation.workspace}`], risk: need === 'read' ? 'ask' : 'danger', rule: `${need}:${key(isDir ? p : path.dirname(p))}`,
    });
    return no ? { error: no } : { path: p };
  }
  if (need === 'write' && mode === 'ask') {
    const no = await confirm(ctx, { tool, title: 'Change a file', detail: p, reasons: ['You chose to be asked before every change.'], risk: 'ask', rule: `write:${key(realPath(ctx.conversation.workspace))}` });
    if (no) return { error: no };
  }
  return { path: p };
}

function* walk(dir: string, opts: { depth: number; all?: boolean }, depth = 0): Generator<{ full: string; dir: boolean; depth: number; skipped: boolean }> {
  let items: fs.Dirent[];
  try { items = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  items.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name));
  for (const i of items) {
    const full = path.join(dir, i.name); const isDir = i.isDirectory();
    const skipped = isDir && !opts.all && SKIP.has(i.name.toLowerCase());
    yield { full, dir: isDir, depth, skipped };
    if (isDir && !skipped && depth + 1 < opts.depth) yield* walk(full, opts, depth + 1);
  }
}

export function globToRegex(g: string) {
  const s = g.replace(/\\/g, '/').replace(/^\.\//, '');
  const body = s.replace(/[.+^$()|[\]]/g, '\\$&').replace(/\*\*\/|\*\*|\*|\?/g, (m) => (m === '**/' ? '(?:.*/)?' : m === '**' ? '.*' : m === '*' ? '[^/]*' : '[^/]'))
    .replace(/\{([^}]*)\}/g, (_m, x: string) => `(?:${x.split(',').join('|')})`);
  return new RegExp(s.includes('/') ? `^${body}$` : `(?:^|/)${body}$`, 'i');
}
const size = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);

const write = (ctx: ToolContext, p: string, text: string) => writeBytes(ctx, p, Buffer.from(text, 'utf8'));
/** Writes a file, checks it and keeps the old version for undo. Finished documents do not have to be tested like programs. */
export function writeBytes(ctx: ToolContext, p: string, after: Buffer, finished = false) {
  const before = fs.existsSync(p) ? fs.readFileSync(p) : null;
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, after);
  if (!fs.readFileSync(p).equals(after)) throw new Error('The file on disk does not match what was written.');
  if (!before) ctx.state.created.add(key(p));
  if (!finished && !/\.(md|txt)$/i.test(p)) ctx.state.unverified.add(p);
  ctx.state.seen.set(key(p), { hash: hashOf(after), range: 'written', callId: ctx.callId });
  ctx.services.history.record(ctx.conversation.id, p, before ? 'modified' : 'created', before, after);
}

/** Finds old_text even when only indentation or spacing differs, which is the usual mistake of small models. */
export function findLoose(source: string, wanted: string): { start: number; end: number }[] {
  const norm = (l: string) => l.trim().replace(/\s+/g, ' ');
  const want = wanted.replace(/^\n+|\s+$/g, '').split('\n').map(norm);
  if (!want.join('')) return [];
  const lines = source.split('\n'); const offs = [0];
  for (const l of lines) offs.push(offs.at(-1)! + l.length + 1);
  const hits = [];
  for (let i = 0; i + want.length <= lines.length; i++) if (want.every((w, k) => norm(lines[i + k]) === w)) hits.push({ start: offs[i], end: offs[i + want.length] - 1 });
  return hits;
}
function reindent(text: string, wanted: string, actual: string) {
  const indent = (s: string) => /^[ \t]*/.exec(s.split('\n').find((l) => l.trim()) ?? '')![0];
  const from = indent(wanted); const to = indent(actual);
  if (from === to) return text;
  return text.split('\n').map((l) => (!l.trim() ? l : l.startsWith(from) ? to + l.slice(from.length) : l)).join('\n');
}

const str = (description: string) => ({ type: 'string', description });

export const filesystemTools: Tool[] = [
  {
    name: 'list_dir', description: 'List a folder as a tree. Dependency and build folders are shown but not opened.', readOnly: true,
    parameters: { type: 'object', properties: { path: str('Folder, default is the workspace'), depth: { type: 'integer', description: 'Levels to open, default 2' } } },
    title: (a) => `List ${a.path || 'workspace'}`,
    run: async (a, ctx) => {
      const r = await access(ctx, a.path || '.', 'read', 'list_dir');
      if (r.error !== undefined) return fail(r.error);
      if (!fs.existsSync(r.path)) return fail(`${a.path} does not exist.`);
      if (!fs.statSync(r.path).isDirectory()) return fail(`${a.path} is a file. Use read_file.`);
      const out: string[] = []; let extra = 0;
      for (const e of walk(r.path, { depth: Math.min(6, Math.max(1, Number(a.depth) || 2)) })) {
        if (out.length >= 250) { extra++; continue; }
        const detail = e.dir ? `/${e.skipped ? ' (not opened)' : ''}` : ` ${size(fs.statSync(e.full, { throwIfNoEntry: false })?.size ?? 0)}`;
        out.push('  '.repeat(e.depth) + path.basename(e.full) + detail);
      }
      return ok(`${show(r.path, ctx)}:\n${out.join('\n') || '(empty folder)'}${extra ? `\n[${extra} more entries, list a subfolder to see them]` : ''}`, `${out.length + extra} entries`);
    },
  },
  {
    name: 'read_file', description: 'Read a text file with line numbers. Long files come in parts; use offset and limit for the part you need.', readOnly: true,
    parameters: { type: 'object', properties: { path: str('File path'), offset: { type: 'integer', description: 'First line, starting at 1' }, limit: { type: 'integer', description: 'Number of lines, default 400' } }, required: ['path'] },
    title: (a) => `Read ${a.path}`,
    run: async (a, ctx) => {
      const r = await access(ctx, a.path, 'read', 'read_file');
      if (r.error !== undefined) return fail(r.error);
      if (!fs.existsSync(r.path)) return fail(`${a.path} does not exist. Use list_dir or search_files to find it.`);
      const st = fs.statSync(r.path);
      if (st.isDirectory()) return fail(`${a.path} is a folder. Use list_dir.`);
      if (st.size > 20 * 1048576) return fail(`The file is ${size(st.size)}, too large to read. Use search_files or a command.`);
      const buf = fs.readFileSync(r.path);
      if (isBinary(buf)) return fail(`${a.path} is a binary file (${size(st.size)}). Use read_document for PDF files.`);
      const lines = redact(buf.toString('utf8').replace(/^﻿/, '')).replace(/\r\n/g, '\n').split('\n');
      const from = Math.max(1, Number(a.offset) || 1); const want = Math.min(1500, Math.max(1, Number(a.limit) || 400));
      if (from > lines.length) return fail(`The file only has ${lines.length} lines.`);
      let chars = 0; const part: string[] = [];
      for (let i = from - 1; i < lines.length && part.length < want && chars < 24000; i++) { const l = clip(lines[i], 1000); part.push(`${i + 1}\t${l}`); chars += l.length + 6; }
      const last = from + part.length - 1; const range = `${from}-${last}`; const hash = hashOf(buf);
      const seen = ctx.state.seen.get(key(r.path));
      if (seen && seen.hash === hash && seen.range === range) return ok(`${a.path} lines ${range} have not changed since you last read them above.`, 'unchanged');
      ctx.state.seen.set(key(r.path), { hash, range, callId: ctx.callId });
      return ok(`${show(r.path, ctx)} (${lines.length} lines)\n${part.join('\n')}${last < lines.length ? `\n[lines ${last + 1}-${lines.length} not shown, read them with offset ${last + 1}]` : ''}`, `${part.length} lines`);
    },
  },
  {
    name: 'write_file', description: 'Create a file with its complete content, or fully replace one you have read. Missing folders are created. Use edit_file for small changes.',
    parameters: { type: 'object', properties: { path: str('File path'), content: str('The complete content') }, required: ['path', 'content'] },
    title: (a) => `Write ${a.path}`,
    run: async (a, ctx) => {
      if (typeof a.content !== 'string') return fail('content is required and must be text.');
      const r = await access(ctx, a.path, 'write', 'write_file');
      if (r.error !== undefined) return fail(r.error);
      const exists = fs.existsSync(r.path);
      if (exists && fs.statSync(r.path).isDirectory()) return fail(`${a.path} is a folder.`);
      if (exists && !ctx.state.seen.has(key(r.path))) return fail(`${a.path} already exists and you have not read it. Read it first so nothing is lost, or choose another name.`);
      if (a.content.includes('[hidden credential]')) return fail('The text contains "[hidden credential]", a placeholder for a real secret. Use edit_file on other lines so the real value stays.');
      write(ctx, r.path, a.content);
      const n = a.content.split('\n').length;
      return ok(`${exists ? 'Replaced' : 'Created'} ${show(r.path, ctx)} (${n} lines).`, `${n} lines`);
    },
  },
  {
    name: 'edit_file', description: 'Replace one piece of text in a file. old_text must be copied from the file without line numbers and be unique.',
    parameters: { type: 'object', properties: { path: str('File path'), old_text: str('Existing text, enough lines to be unique'), new_text: str('Replacement'), replace_all: { type: 'boolean', description: 'Replace every occurrence' } }, required: ['path', 'old_text', 'new_text'] },
    title: (a) => `Edit ${a.path}`,
    run: async (a, ctx) => {
      if (typeof a.old_text !== 'string' || typeof a.new_text !== 'string' || !a.old_text) return fail('old_text and new_text are required.');
      if (a.old_text === a.new_text) return fail('old_text and new_text are the same.');
      const r = await access(ctx, a.path, 'write', 'edit_file');
      if (r.error !== undefined) return fail(r.error);
      if (!fs.existsSync(r.path)) return fail(`${a.path} does not exist. Use write_file to create it.`);
      const raw = fs.readFileSync(r.path);
      if (isBinary(raw)) return fail('This is a binary file.');
      if ((a.old_text + a.new_text).includes('[hidden credential]')) return fail('Lines with a hidden credential cannot be edited. Ask the user to change that line.');
      const original = raw.toString('utf8'); const crlf = original.includes('\r\n'); const text = original.replace(/\r\n/g, '\n');
      const old = a.old_text.replace(/\r\n/g, '\n'); let next = a.new_text.replace(/\r\n/g, '\n');
      const count = text.split(old).length - 1; let n = count; let result: string; let at: number;
      if (count === 1 || (count > 1 && a.replace_all)) { at = text.indexOf(old); result = text.split(old).join(next); }
      else if (count > 1) return fail(`old_text appears ${count} times in ${a.path}. Include more surrounding lines, or set replace_all.`);
      else {
        const plain = (s: string) => s.replace(/^\d+\t/gm, '');
        const hits = findLoose(text, plain(old));
        if (hits.length !== 1) return fail(`old_text was not found in ${a.path}${hits.length ? ' exactly, and several places are similar' : ''}. Read the file again and copy the text exactly.`);
        const [h] = hits;
        next = reindent(plain(next).replace(/^\n+|\s+$/g, ''), plain(old), text.slice(h.start, h.end));
        at = h.start; n = 1; result = text.slice(0, h.start) + next + text.slice(h.end);
      }
      write(ctx, r.path, crlf ? result.replace(/\n/g, '\r\n') : result);
      return ok(`Edited ${show(r.path, ctx)}: ${n} replacement${n > 1 ? 's' : ''}, starting at line ${result.slice(0, at).split('\n').length}.`, `${n} change${n > 1 ? 's' : ''}`);
    },
  },
  {
    name: 'search_files', description: 'Find files by name pattern, by text inside them, or both.', readOnly: true,
    parameters: { type: 'object', properties: { pattern: str('Regular expression to find inside files. Leave out to only match names'), glob: str('Name filter such as *.ts or src/**/*.py'), path: str('Folder, default is the workspace') } },
    title: (a) => `Search ${a.pattern ? `"${a.pattern}"` : a.glob ?? ''}`,
    run: async (a, ctx) => {
      if (!a.pattern && !a.glob) return fail('Give a pattern, a glob, or both.');
      const r = await access(ctx, a.path || '.', 'read', 'search_files');
      if (r.error !== undefined) return fail(r.error);
      let re: RegExp | null = null;
      if (a.pattern) { try { re = new RegExp(a.pattern, 'i'); } catch { re = new RegExp(String(a.pattern).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'); } }
      const glob = a.glob ? globToRegex(a.glob) : null;
      const out: string[] = []; let files = 0; let hits = 0; let timedOut = false; const end = Date.now() + 15000;
      for (const e of walk(r.path, { depth: 25 })) {
        if (Date.now() > end || ctx.signal.aborted) { timedOut = true; break; }
        if (e.dir || (glob && !glob.test(path.relative(r.path, e.full).replace(/\\/g, '/')))) continue;
        if (!re) { files++; if (out.length < 200) out.push(show(e.full, ctx)); continue; }
        if (isSensitive(e.full)) continue;
        const st = fs.statSync(e.full, { throwIfNoEntry: false });
        if (!st || st.size > 2 * 1048576) continue;
        let b: Buffer; try { b = fs.readFileSync(e.full); } catch { continue; }
        if (isBinary(b)) continue;
        b.toString('utf8').split(/\r?\n/).forEach((l, i) => {
          if (l.length > 5000 || !re.test(l)) return;
          hits++; if (out.length < 100) out.push(`${show(e.full, ctx)}:${i + 1}: ${clip(l.trim(), 200)}`);
        });
      }
      const total = re ? hits : files;
      return ok(total ? `${redact(out.join('\n'))}${total > out.length ? `\n[${total - out.length} more matches, narrow the search]` : ''}${timedOut ? '\n[stopped after 15 seconds]' : ''}` : 'No matches.', `${total} match${total === 1 ? '' : 'es'}`);
    },
  },
  {
    name: 'manage_path', description: 'Create a folder, or move, rename, copy or delete a file or folder. Deleted items go to the recycle bin.',
    parameters: { type: 'object', properties: { action: { type: 'string', enum: ['mkdir', 'move', 'copy', 'delete'] }, path: str('Source path'), to: str('Destination for move and copy') }, required: ['action', 'path'] },
    title: (a) => `${({ mkdir: 'Create folder', move: 'Move', copy: 'Copy', delete: 'Delete' } as Record<string, string>)[a.action] ?? a.action} ${a.path}${a.to ? ` to ${a.to}` : ''}`,
    run: async (a, ctx) => {
      if (!['mkdir', 'move', 'copy', 'delete'].includes(a.action)) return fail('action must be mkdir, move, copy or delete.');
      const r = await access(ctx, a.path, a.action === 'copy' ? 'read' : 'write', 'manage_path');
      if (r.error !== undefined) return fail(r.error);
      const p = r.path; const cid = ctx.conversation.id;
      if (a.action === 'mkdir') { fs.mkdirSync(p, { recursive: true }); return ok(`Folder ${show(p, ctx)} is ready.`); }
      if (!fs.existsSync(p)) return fail(`${a.path} does not exist.`);
      const isDir = fs.statSync(p).isDirectory();
      if (a.action !== 'copy' && ctx.roots.some((x) => isInside(realPath(x), p))) return fail('The workspace folder itself cannot be moved or deleted.');
      if (a.action === 'delete') {
        if (!ctx.state.created.has(key(p))) {
          const n = isDir ? [...walk(p, { depth: 25, all: true })].filter((e) => !e.dir).length : 1;
          const no = await confirm(ctx, { tool: 'manage_path', title: `Delete ${isDir ? `a folder with ${n} files` : 'a file'}`, detail: p, reasons: ['It is moved to the recycle bin.'], risk: 'danger', rule: null });
          if (no) return fail(no);
        }
        const before = isDir ? null : fs.readFileSync(p);
        await ctx.services.trash(p);
        if (fs.existsSync(p)) return fail(`${a.path} could not be deleted. It may be in use.`);
        ctx.state.seen.delete(key(p)); ctx.state.created.delete(key(p)); ctx.state.unverified.delete(p);
        if (before) ctx.services.history.record(cid, p, 'deleted', before, null);
        return ok(`Deleted ${show(p, ctx)} (moved to the recycle bin).`);
      }
      const t = await access(ctx, a.to, 'write', 'manage_path');
      if (t.error !== undefined) return fail(t.error);
      let to = t.path; const same = key(to) === key(p);
      if (!same && fs.existsSync(to) && fs.statSync(to).isDirectory()) to = path.join(to, path.basename(p));
      if (!same && fs.existsSync(to)) return fail(`${show(to, ctx)} already exists. Nothing was changed.`);
      if (!same && isDir && isInside(to, p)) return fail('A folder cannot be placed inside itself.');
      fs.mkdirSync(path.dirname(to), { recursive: true });
      const copy = () => fs.cpSync(p, to, { recursive: true, errorOnExist: true, force: false });
      if (a.action === 'copy') copy();
      else try { fs.renameSync(p, to); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EXDEV') throw e; copy(); fs.rmSync(p, { recursive: true }); }
      if (!fs.existsSync(to)) return fail('The result could not be found after the operation.');
      if (a.action === 'copy') { ctx.state.created.add(key(to)); if (!isDir) ctx.services.history.record(cid, to, 'created', null, fs.readFileSync(to)); }
      else {
        if (ctx.state.created.delete(key(p))) ctx.state.created.add(key(to));
        const s = ctx.state.seen.get(key(p)); if (s) { ctx.state.seen.delete(key(p)); ctx.state.seen.set(key(to), s); }
      }
      return ok(`${a.action === 'copy' ? 'Copied' : 'Moved'} ${show(p, ctx)} to ${show(to, ctx)}.`);
    },
  },
  {
    name: 'project_overview', description: 'Summarize an existing project: languages, key files, scripts, dependencies and git state. Use it first on unfamiliar code.', readOnly: true,
    parameters: { type: 'object', properties: { path: str('Folder, default is the workspace') } },
    title: (a) => `Inspect project ${a.path || ''}`.trim(),
    run: async (a, ctx) => {
      const r = await access(ctx, a.path || '.', 'read', 'project_overview');
      if (r.error !== undefined) return fail(r.error);
      if (!fs.existsSync(r.path) || !fs.statSync(r.path).isDirectory()) return fail('That folder does not exist.');
      const ext = new Map<string, number>(); let files = 0; const keyFiles: string[] = [];
      const KEY = /^(package\.json|pyproject\.toml|requirements.*\.txt|cargo\.toml|go\.mod|pom\.xml|build\.gradle.*|cmakelists\.txt|makefile|.*\.csproj|.*\.sln|composer\.json|gemfile|dockerfile|readme\.md|tsconfig\.json|vite\.config\..*)$/i;
      for (const e of walk(r.path, { depth: 12 })) {
        if (e.dir) continue;
        files++; const x = path.extname(e.full).toLowerCase() || '(none)'; ext.set(x, (ext.get(x) ?? 0) + 1);
        if (KEY.test(path.basename(e.full)) && keyFiles.length < 25) keyFiles.push(e.full);
        if (files > 20000) break;
      }
      const top = [...ext].sort((x, y) => y[1] - x[1]).slice(0, 8).map(([k, v]) => `${k} ${v}`).join(', ');
      const out = [`Folder: ${r.path}`, files ? `Files: ${files} (${top})` : 'The folder has no files yet.'];
      if (keyFiles.length) out.push(`Key files: ${keyFiles.map((m) => show(m, ctx)).join(', ')}`);
      for (const m of keyFiles.filter((x) => /package\.json$/i.test(x)).slice(0, 3)) {
        try {
          const j = JSON.parse(fs.readFileSync(m, 'utf8'));
          const scripts = Object.entries(j.scripts ?? {}).map(([k, v]) => `${k} = ${clip(String(v), 80)}`).join('; ');
          const deps = [...Object.keys(j.dependencies ?? {}), ...Object.keys(j.devDependencies ?? {})].join(', ');
          out.push(`${show(m, ctx)}: scripts: ${scripts || 'none'}. Dependencies: ${clip(deps, 500) || 'none'}`);
        } catch { out.push(`${show(m, ctx)} is not valid JSON.`); }
      }
      const readme = keyFiles.find((m) => /readme\.md$/i.test(m));
      if (readme) out.push(`README start:\n${clip(redact(fs.readFileSync(readme, 'utf8')), 900)}`);
      out.push(fs.existsSync(path.join(r.path, '.git')) ? 'This is a git repository.' : 'This is not a git repository.');
      return ok(out.join('\n'), `${files} files`);
    },
  },
];
