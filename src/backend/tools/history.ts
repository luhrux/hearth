import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AppEvent, FileChange } from '@shared/types';
import type { Database } from '../database/db';
import { DOCUMENTS, readDocument } from '../documents/read';
import { lineChange } from '../services/text';

export const hashOf = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');
const MAX_BACKUP = 50 * 1024 * 1024;

/** Keeps a copy of every file before the assistant changes it, so each change can be undone. */
export class FileHistory {
  constructor(private db: Database, private dir: string, private emit: (e: AppEvent) => void, private trash: (p: string) => Promise<void>) {}
  record(conversationId: string, file: string, kind: FileChange['kind'], before: Buffer | null, after: Buffer | null) {
    let backup: string | null = null;
    if (before && before.length <= MAX_BACKUP) { fs.mkdirSync(this.dir, { recursive: true }); backup = path.join(this.dir, randomUUID()); fs.writeFileSync(backup, before); }
    const bin = (b: Buffer | null) => !!b?.subarray(0, 8000).includes(0);
    const { added, removed } = bin(before) || bin(after) ? { added: 0, removed: 0 } : lineChange(before?.toString('utf8') ?? '', after?.toString('utf8') ?? '');
    const c = this.db.addChange({ conversationId, path: file, kind, added, removed, backup, afterHash: after ? hashOf(after) : null });
    this.emit({ type: 'file-change', change: publicChange(c) });
  }
  /** Undo one change. Refuses when the file was edited since, because that would lose newer work. */
  async revert(id: string): Promise<FileChange> {
    const c = this.db.change(id);
    if (!c || c.reverted) throw new Error('This change was already undone.');
    const current = fs.existsSync(c.path) ? fs.readFileSync(c.path) : null;
    if (c.kind === 'deleted') { if (current) throw new Error('A new file with this name exists now.'); }
    else if (!current || hashOf(current) !== c.afterHash) throw new Error('The file was changed again later. Undo the newer change first.');
    if (c.kind === 'created') await this.trash(c.path);
    else if (c.backup && fs.existsSync(c.backup)) { fs.mkdirSync(path.dirname(c.path), { recursive: true }); fs.copyFileSync(c.backup, c.path); }
    else throw new Error('No backup is available for this change.');
    this.db.markReverted(id);
    const change = publicChange(this.db.change(id)!);
    this.emit({ type: 'file-change', change });
    return change;
  }
  async diff(id: string): Promise<{ before: string; after: string }> {
    const c = this.db.change(id); if (!c) throw new Error('Change not found.');
    const read = async (f: string | null) => {
      if (!f || !fs.existsSync(f)) return ''; const b = fs.readFileSync(f);
      if (DOCUMENTS.test(c.path)) return readDocument(b, c.path).then((d) => d.pages.join('\n\n').slice(0, 400000), (e) => `(${(e as Error).message})`);
      return b.subarray(0, 8000).includes(0) ? `(Not a text file, ${b.length.toLocaleString('en')} bytes)` : b.toString('utf8').slice(0, 400000);
    };
    return { before: await read(c.backup), after: c.kind === 'deleted' ? '' : await read(c.path) };
  }
  purge(conversationId: string) { for (const c of this.db.changes(conversationId)) if (c.backup) fs.rmSync(c.backup, { force: true }); }
}
export const publicChange = ({ id, conversationId, path: p, kind, added, removed, createdAt, reverted }: FileChange): FileChange => ({ id, conversationId, path: p, kind, added, removed, createdAt, reverted });
