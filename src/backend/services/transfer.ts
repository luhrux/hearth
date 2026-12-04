import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Conversation, Message, StoragePart } from '@shared/types';
import type { Database } from '../database/db';

interface Saved { title: string; favorite: boolean; createdAt: number; updatedAt: number; model: string | null; messages: Pick<Message, 'role' | 'content' | 'thinking' | 'toolCalls' | 'toolCallId' | 'toolName' | 'meta' | 'createdAt'>[] }
export interface ConversationFile { hearthConversations: 1; exportedAt: string; conversations: Saved[] }
const FORMAT = 1;

const save = (c: Conversation, list: Message[]): Saved => ({ title: c.title, favorite: c.favorite, createdAt: c.createdAt, updatedAt: c.updatedAt, model: c.model, messages: list.map(({ role, content, thinking, toolCalls, toolCallId, toolName, meta, createdAt }) => ({ role, content, thinking, toolCalls, toolCallId, toolName, meta, createdAt })) });
export function exportJson(db: Database, ids: string[]): ConversationFile { return { hearthConversations: FORMAT, exportedAt: new Date().toISOString(), conversations: ids.map((id) => save(db.conversation(id), db.messages(id))) }; }

/** A readable document of a conversation. The fence is always longer than any inside the text, so the output of tools cannot break out of it. */
export function exportMarkdown(db: Database, id: string): string {
  const c = db.conversation(id); const all = db.messages(id).filter((m) => !m.meta.hidden); const results = new Map(all.filter((m) => m.role === 'tool').map((m) => [m.toolCallId, m])); const out = [`# ${c.title}`, `${new Date(c.createdAt).toLocaleString()}, workspace \`${c.workspace}\``];
  const block = (t: string) => { const fence = '`'.repeat(Math.max(3, ...[...t.matchAll(/`+/g)].map((m) => m[0].length + 1))); return `${fence}\n${t}\n${fence}`; };
  for (const m of all) {
    if (m.role === 'tool') continue;
    out.push(`## ${m.role === 'user' ? 'You' : 'Hearth'}`); if (m.attachments.length) out.push(`Attached: ${m.attachments.map((a) => a.name).join(', ')}`); if (m.content) out.push(m.content);
    for (const t of m.toolCalls) { const r = results.get(t.id); out.push(`<details><summary>${t.name}${r ? (r.meta.ok ? '' : ' (failed)') : ''}</summary>\n\n${block(JSON.stringify(t.args, null, 2))}\n${r ? `\n${block(r.content)}\n` : ''}\n</details>`); }
  }
  return `${out.join('\n\n')}\n`;
}

const str = (v: unknown, max = 2_000_000) => (typeof v === 'string' ? v.slice(0, max) : '');
const time = (v: unknown) => (typeof v === 'number' && v > 0 && v < Date.now() + 864e5 ? v : Date.now());
/** Adds conversations from a file as new ones. Existing conversations are never touched, and nothing in the file is carried out. */
export function importConversations(db: Database, text: string, workspace: string): number {
  let f: any; try { f = JSON.parse(text); } catch { throw new Error('This file does not hold Hearth conversations.'); }
  if (f?.hearthConversations !== FORMAT || !Array.isArray(f.conversations)) throw new Error('This file does not hold Hearth conversations.');
  let n = 0;
  for (const c of f.conversations.slice(0, 10000)) {
    if (!c || !Array.isArray(c.messages)) continue;
    const id = randomUUID(); const ids = new Map<string, string>(); const call = (v: unknown) => { const k = str(v, 200); if (!ids.has(k)) ids.set(k, randomUUID()); return ids.get(k)!; };
    db.importConversation({ id, title: str(c.title, 120) || 'Imported conversation', favorite: c.favorite === true, workspace, createdAt: time(c.createdAt), updatedAt: time(c.updatedAt) }, c.messages.filter((m: any) => ['user', 'assistant', 'tool'].includes(m?.role)).map((m: any) => ({
      role: m.role, content: str(m.content), thinking: str(m.thinking), createdAt: time(m.createdAt), toolCallId: m.toolCallId ? call(m.toolCallId) : null, toolName: m.toolName ? str(m.toolName, 100) : null,
      toolCalls: (Array.isArray(m.toolCalls) ? m.toolCalls : []).slice(0, 100).map((t: any) => ({ id: call(t?.id), name: str(t?.name, 100), args: t?.args && typeof t.args === 'object' ? t.args : {} })), meta: { ok: m.meta?.ok === true, summary: str(m.meta?.summary, 300) || undefined, hidden: m.meta?.hidden === true || undefined, model: str(m.meta?.model, 200) || undefined },
    }))); n++;
  }
  if (!n) throw new Error('This file holds no conversations.'); return n;
}

export async function sizeOf(p: string): Promise<number> {
  const st = await fs.promises.stat(p).catch(() => null); if (!st) return 0; if (!st.isDirectory()) return st.size;
  let n = 0; for (const i of await fs.promises.readdir(p, { withFileTypes: true }).catch(() => [])) n += i.isDirectory() ? await sizeOf(path.join(p, i.name)) : ((await fs.promises.stat(path.join(p, i.name)).catch(() => null))?.size ?? 0);
  return n;
}
export async function storageParts(dataDir: string, o: { modelsDir: string; browsersDir: string; runtimeDir: string }): Promise<StoragePart[]> {
  const at = (...p: string[]) => path.join(dataDir, ...p); const db = async (n: string) => (await Promise.all(['', '-wal', '-shm'].map((s) => sizeOf(at(n + s))))).reduce((a, b) => a + b, 0);
  return Promise.all(([
    ['models', 'Models', o.modelsDir, false, () => sizeOf(o.modelsDir)], ['runtime', 'Ollama', o.runtimeDir, false, () => sizeOf(o.runtimeDir)], ['browser', 'Browser of the assistant', o.browsersDir, false, () => sizeOf(o.browsersDir)],
    ['database', 'Conversations, memories and settings', at('hearth.db'), false, () => db('hearth.db')], ['backups', 'Copies for undoing file changes', at('backups'), true, () => sizeOf(at('backups'))], ['index', 'Search index of projects', at('index.db'), true, () => db('index.db')], ['logs', 'Log files', at('logs'), true, () => sizeOf(at('logs'))], ['look', 'Pictures and fonts of your themes', at('appearance'), false, () => sizeOf(at('appearance'))],
  ] as const).map(async ([id, name, p, clearable, size]): Promise<StoragePart> => ({ id, name, path: p, clearable, bytes: await size() })));
}
