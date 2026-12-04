import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { isSensitive } from '../security/paths';
import { words } from '../memory/store';

const SKIP = new Set(['node_modules', '.git', '.venv', 'venv', '__pycache__', 'dist', 'build', 'out', 'target', 'bin', 'obj', '.next', '.vite', 'coverage', '.idea', '.vs', '.pytest_cache', '.mypy_cache', 'vendor']);
const GENERATED = /(\.min\.(js|css)|\.map|package-lock\.json|yarn\.lock|pnpm-lock\.yaml|cargo\.lock|poetry\.lock|\.svg)$/i;
const LINES = 60; const MAX_FILES = 20000; const MAX_SIZE = 1048576;
export interface Hit { path: string; from: number; to: number }
export interface IndexState { files: number; updatedAt: number; complete: boolean }

/** Adds the parts of joined names, so "settings" also finds userSettings and user_settings. */
export const split = (s: string) => s.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').replace(/[_\-./\\]+/g, ' ');

/**
 * Finds the places in a project that belong to a question without reading every file again.
 * Only word positions are stored, never the text itself. The whole file is a cache that can be deleted at any time.
 */
export class ProjectIndex {
  private db: DatabaseSync | null = null; private busy = new Map<string, Promise<IndexState>>(); private last = new Map<string, IndexState>();
  constructor(private file: string) {}
  private open() {
    if (this.db) return this.db;
    const make = () => {
      fs.mkdirSync(path.dirname(this.file), { recursive: true }); const db = new DatabaseSync(this.file);
      db.exec(`PRAGMA journal_mode = WAL; PRAGMA synchronous = OFF; PRAGMA foreign_keys = ON;
        CREATE TABLE IF NOT EXISTS files (id INTEGER PRIMARY KEY, project TEXT NOT NULL, path TEXT NOT NULL, mtime INTEGER NOT NULL, size INTEGER NOT NULL, UNIQUE (project, path));
        CREATE TABLE IF NOT EXISTS chunks (id INTEGER PRIMARY KEY, file INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE, line INTEGER NOT NULL, lines INTEGER NOT NULL);
        CREATE INDEX IF NOT EXISTS chunk_file ON chunks (file);
        CREATE VIRTUAL TABLE IF NOT EXISTS text USING fts5(name, body, content = '', contentless_delete = 1, tokenize = 'porter unicode61');`);
      return db;
    };
    try { this.db = make(); } catch { for (const s of ['', '-wal', '-shm']) fs.rmSync(this.file + s, { force: true }); this.db = make(); }
    return this.db;
  }
  /** After a deletion SQLite reports a row number of the word index that does not fit into a normal number. */
  private erase(sql: string, p: string | number) { const st = this.open().prepare(sql); st.setReadBigInts(true); st.run(p); }
  close() { this.db?.close(); this.db = null; }
  clear() { this.close(); this.last.clear(); for (const s of ['', '-wal', '-shm']) fs.rmSync(this.file + s, { force: true }); }
  remove(project: string) { this.erase('DELETE FROM text WHERE rowid IN (SELECT c.id FROM chunks c JOIN files f ON f.id = c.file WHERE f.project = ?)', project); this.erase('DELETE FROM files WHERE project = ?', project); this.last.delete(project); }
  state(project: string): IndexState { return this.last.get(project) ?? { files: Number((this.open().prepare('SELECT COUNT(*) AS n FROM files WHERE project = ?').get(project) as { n: number }).n), updatedAt: 0, complete: false }; }

  /** Reads only files that are new or changed. Works in small steps, so the window stays responsive. */
  async update(project: string, root: string, maxMs = 20000): Promise<IndexState> {
    const now = this.last.get(project); if (now?.complete && Date.now() - now.updatedAt < 15000) return now;
    const running = this.busy.get(project); if (running) return running;
    const work = this.scan(project, root, maxMs).finally(() => this.busy.delete(project)); this.busy.set(project, work); return work;
  }
  private async scan(project: string, root: string, maxMs: number): Promise<IndexState> {
    const end = Date.now() + maxMs; let slice = Date.now(); let complete = true; const old = new Map((this.open().prepare('SELECT id, path, mtime, size FROM files WHERE project = ?').all(project) as { id: number; path: string; mtime: number; size: number }[]).map((f) => [f.path, f])); const seen = new Set<string>(); const dirs = [root];
    while (dirs.length) {
      const dir = dirs.shift()!; let items: fs.Dirent[]; try { items = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { continue; }
      for (const i of items) {
        if (Date.now() > end || seen.size >= MAX_FILES) { complete = false; break; }
        const full = path.join(dir, i.name);
        if (i.isDirectory()) { if (!SKIP.has(i.name.toLowerCase())) dirs.push(full); continue; }
        if (!i.isFile() || GENERATED.test(i.name) || isSensitive(full)) continue;
        if (Date.now() - slice > 12) { await new Promise((r) => setImmediate(r)); slice = Date.now(); }
        const st = fs.statSync(full, { throwIfNoEntry: false }); if (!st || st.size > MAX_SIZE || !st.size) continue;
        const rel = path.relative(root, full).replace(/\\/g, '/'); seen.add(rel); const had = old.get(rel); if (had && had.mtime === Math.floor(st.mtimeMs) && had.size === st.size) continue;
        let b: Buffer; try { b = fs.readFileSync(full); } catch { continue; }
        this.store(project, rel, Math.floor(st.mtimeMs), st.size, b.subarray(0, 8000).includes(0) ? '' : b.toString('utf8'), had?.id);
      }
      if (!complete) break;
    }
    if (complete) for (const [p, f] of old) if (!seen.has(p)) this.drop(f.id);
    const s = { files: seen.size, updatedAt: Date.now(), complete }; this.last.set(project, s); return s;
  }
  private drop(id: number) { this.erase('DELETE FROM text WHERE rowid IN (SELECT id FROM chunks WHERE file = ?)', id); this.erase('DELETE FROM files WHERE id = ?', id); }
  private store(project: string, rel: string, mtime: number, size: number, text: string, old?: number) {
    const db = this.open(); db.exec('BEGIN');
    try {
      if (old !== undefined) this.drop(old);
      const id = Number(db.prepare('INSERT INTO files (project, path, mtime, size) VALUES (?, ?, ?, ?)').run(project, rel, mtime, size).lastInsertRowid); const lines = text ? text.split(/\r?\n/) : []; const name = `${rel} ${split(rel)}`;
      const chunk = db.prepare('INSERT INTO chunks (file, line, lines) VALUES (?, ?, ?)'); const fts = db.prepare('INSERT INTO text (rowid, name, body) VALUES (?, ?, ?)');
      for (let i = 0; i < Math.max(1, lines.length); i += LINES) {
        const part = lines.slice(i, i + LINES + 8).map((l) => l.slice(0, 1000)).join('\n'); const row = chunk.run(id, i + 1, Math.min(LINES, Math.max(1, lines.length - i))).lastInsertRowid;
        fts.run(row, name, `${part}\n${split(part)}`);
      }
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
  }

  /** The best places for a question, at most two per file. */
  search(project: string, query: string, limit = 8): Hit[] {
    const w = [...new Set([...words(query), ...words(split(query))])].slice(0, 24); if (!w.length) return [];
    const rows = this.open().prepare(`SELECT f.path, c.line, c.lines, bm25(text, 4.0, 1.0) AS rank FROM text t JOIN chunks c ON c.id = t.rowid JOIN files f ON f.id = c.file WHERE text MATCH ? AND f.project = ? ORDER BY rank LIMIT 60`)
      .all(w.map((x) => `"${x.replace(/"/g, '')}"`).join(' OR '), project) as { path: string; line: number; lines: number }[];
    const per = new Map<string, number>(); const out: Hit[] = [];
    for (const r of rows) { const n = per.get(r.path) ?? 0; if (n >= 2) continue; per.set(r.path, n + 1); out.push({ path: r.path, from: r.line, to: r.line + r.lines - 1 }); if (out.length >= limit) break; }
    return out;
  }
}
