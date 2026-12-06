import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { BenchmarkResult } from '@shared/platform';
import type { Conversation, CustomTool, Schedule, FileChange, FoundMessage, LogEntry, McpServerConfig, Memory, MemoryCategory, Message, Project, ProjectSettings, Settings } from '@shared/types';

// Each entry upgrades the schema by one version. Never edit an entry that has shipped; add a new one.
const MIGRATIONS = [`
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, path TEXT NOT NULL, instructions TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);
CREATE TABLE conversations (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, project_id TEXT REFERENCES projects(id) ON DELETE SET NULL, favorite INTEGER NOT NULL DEFAULT 0,
  workspace TEXT NOT NULL, model TEXT, mode TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'idle', plan TEXT NOT NULL DEFAULT '[]',
  summary TEXT NOT NULL DEFAULT '', summary_up_to INTEGER NOT NULL DEFAULT 0, input_tokens INTEGER NOT NULL DEFAULT 0, output_tokens INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE messages (
  id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE, seq INTEGER NOT NULL, role TEXT NOT NULL,
  content TEXT NOT NULL, thinking TEXT NOT NULL DEFAULT '', tool_calls TEXT NOT NULL DEFAULT '[]', tool_call_id TEXT, tool_name TEXT,
  attachments TEXT NOT NULL DEFAULT '[]', meta TEXT NOT NULL DEFAULT '{}', pruned INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL,
  UNIQUE (conversation_id, seq));
CREATE TABLE memories (id TEXT PRIMARY KEY, category TEXT NOT NULL, project_id TEXT REFERENCES projects(id) ON DELETE CASCADE, content TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE VIRTUAL TABLE memories_fts USING fts5(id UNINDEXED, content, tokenize = 'porter unicode61');
CREATE TABLE tool_log (id INTEGER PRIMARY KEY, conversation_id TEXT NOT NULL, tool TEXT NOT NULL, detail TEXT NOT NULL, decision TEXT NOT NULL, ok INTEGER NOT NULL, ms INTEGER NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE file_changes (id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE, path TEXT NOT NULL, kind TEXT NOT NULL, added INTEGER NOT NULL, removed INTEGER NOT NULL, backup TEXT, after_hash TEXT, reverted INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
CREATE TABLE mcp_servers (id TEXT PRIMARY KEY, config TEXT NOT NULL);
CREATE TABLE custom_tools (id TEXT PRIMARY KEY, config TEXT NOT NULL);
`, `
CREATE TABLE benchmarks (id TEXT PRIMARY KEY, model TEXT NOT NULL, created_at INTEGER NOT NULL, result TEXT NOT NULL);
`, `
ALTER TABLE conversations ADD COLUMN parent_id TEXT;
ALTER TABLE conversations ADD COLUMN archived INTEGER NOT NULL DEFAULT 0;
ALTER TABLE projects ADD COLUMN settings TEXT NOT NULL DEFAULT '{}';
`, `
CREATE TABLE schedules (id TEXT PRIMARY KEY, config TEXT NOT NULL);
`];

type Row = Record<string, any>;
const now = () => Date.now();
/** One damaged value must not make everything else unreadable. */
const json = <T>(text: string, or: T): T => { try { return (JSON.parse(text) as T) ?? or; } catch { return or; } };

const toConversation = (r: Row): Conversation => ({
  id: r.id, title: r.title, projectId: r.project_id, favorite: !!r.favorite, workspace: r.workspace, model: r.model, mode: r.mode, status: r.status,
  plan: json(r.plan, []), summary: r.summary, summaryUpTo: r.summary_up_to, inputTokens: r.input_tokens, outputTokens: r.output_tokens, createdAt: r.created_at, updatedAt: r.updated_at, archived: !!r.archived, parentId: r.parent_id,
});
const toMessage = (r: Row): Message => ({
  id: r.id, conversationId: r.conversation_id, seq: r.seq, role: r.role, content: r.content, thinking: r.thinking, toolCalls: json(r.tool_calls, []),
  toolCallId: r.tool_call_id, toolName: r.tool_name, attachments: json(r.attachments, []), meta: json(r.meta, {}), pruned: !!r.pruned, createdAt: r.created_at,
});
const toMemory = (r: Row): Memory => ({ id: r.id, category: r.category, projectId: r.project_id, content: r.content, createdAt: r.created_at, updatedAt: r.updated_at });
const toProject = (r: Row): Project => ({ id: r.id, name: r.name, path: r.path, instructions: r.instructions, createdAt: r.created_at, settings: { mode: null, model: null, toolRules: {}, ...json(r.settings, {}) } });
export type StoredChange = FileChange & { backup: string | null; afterHash: string | null };
const toChange = (r: Row): StoredChange => ({
  id: r.id, conversationId: r.conversation_id, path: r.path, kind: r.kind, added: r.added, removed: r.removed, createdAt: r.created_at, reverted: !!r.reverted, backup: r.backup, afterHash: r.after_hash,
});

export class Database {
  private db: DatabaseSync;
  constructor(file: string) {
    if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
    const version = (this.db.prepare('PRAGMA user_version').get() as Row).user_version as number;
    for (let v = version; v < MIGRATIONS.length; v++) this.tx(() => { this.db.exec(MIGRATIONS[v]); this.db.exec(`PRAGMA user_version = ${v + 1}`); });
  }
  close() { this.db.close(); }
  private tx<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try { const r = fn(); this.db.exec('COMMIT'); return r; } catch (e) { this.db.exec('ROLLBACK'); throw e; }
  }
  private all(sql: string, ...p: SQLInputValue[]) { return this.db.prepare(sql).all(...p) as Row[]; }
  private one(sql: string, ...p: SQLInputValue[]) { return this.db.prepare(sql).get(...p) as Row | undefined; }
  private run(sql: string, ...p: SQLInputValue[]) { return this.db.prepare(sql).run(...p); }

  // Settings
  /** Values that cannot be read are undefined. */
  readSettings(): Record<string, unknown> { return Object.fromEntries(this.all('SELECT * FROM settings').map((r) => [r.key, json<unknown>(r.value, undefined)])); }
  writeSettings(patch: Partial<Settings>) {
    this.tx(() => { for (const [k, v] of Object.entries(patch)) if (v !== undefined) this.run('INSERT INTO settings VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', k, JSON.stringify(v)); });
  }

  // Projects
  projects() { return this.all('SELECT * FROM projects ORDER BY name COLLATE NOCASE').map(toProject); }
  project(id: string | null) { const r = id ? this.one('SELECT * FROM projects WHERE id = ?', id) : undefined; return r ? toProject(r) : null; }
  saveProject(p: { id?: string; name: string; path: string; instructions?: string; settings?: ProjectSettings }): Project {
    const id = p.id ?? randomUUID();
    const old = this.project(id);
    this.run('INSERT INTO projects (id, name, path, instructions, created_at, settings) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET name = excluded.name, path = excluded.path, instructions = excluded.instructions, settings = excluded.settings', id, p.name, p.path, p.instructions ?? old?.instructions ?? '', now(), JSON.stringify(p.settings ?? old?.settings ?? {}));
    return this.project(id)!;
  }
  deleteProject(id: string) {
    this.tx(() => { this.run('DELETE FROM memories_fts WHERE id IN (SELECT id FROM memories WHERE project_id = ?)', id); this.run('DELETE FROM projects WHERE id = ?', id); });
  }

  // Conversations
  conversations(search = '', archived = false) {
    if (!search.trim()) return this.all('SELECT * FROM conversations WHERE archived = ? ORDER BY updated_at DESC', Number(archived)).map(toConversation);
    const like = `%${search.trim().replace(/[\\%_]/g, '\\$&')}%`;
    return this.all(`SELECT * FROM conversations c WHERE archived = ? AND (title LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = c.id AND m.role <> 'tool' AND m.content LIKE ? ESCAPE '\\')) ORDER BY updated_at DESC`, Number(archived), like, like).map(toConversation);
  }
  everyConversation() { return this.all('SELECT * FROM conversations ORDER BY updated_at DESC').map(toConversation); }
  projectConversations(projectId: string) { return this.all('SELECT * FROM conversations WHERE project_id = ? ORDER BY updated_at DESC', projectId).map(toConversation); }
  /** Finds text in messages and returns a little of what stands around it. */
  findMessages(text: string, limit = 60): FoundMessage[] {
    const q = text.trim(); if (q.length < 2) return []; const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
    return this.all(`SELECT m.id, m.conversation_id, m.role, m.content, m.created_at, c.title FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE m.role <> 'tool' AND m.content LIKE ? ESCAPE '\\' AND COALESCE(json_extract(m.meta, '$.hidden'), 0) = 0 ORDER BY m.created_at DESC LIMIT ?`, like, limit).map((r) => {
      const i = Math.max(0, r.content.toLowerCase().indexOf(q.toLowerCase())); const flat = (s: string) => s.replace(/\s+/g, ' ');
      return { conversationId: r.conversation_id, title: r.title, messageId: r.id, role: r.role, before: flat(r.content.slice(Math.max(0, i - 60), i)), match: flat(r.content.slice(i, i + q.length)), after: flat(r.content.slice(i + q.length, i + q.length + 120)), createdAt: r.created_at };
    });
  }
  /** Copies a conversation up to a message into a new one. Both continue on their own from there. */
  branchConversation(from: string, upTo: number, title: string): Conversation {
    const c = this.conversation(from); const id = randomUUID(); const t = now();
    this.tx(() => {
      const summary = c.summaryUpTo <= upTo ? [c.summary, c.summaryUpTo] as const : ['', 0] as const;
      this.run('INSERT INTO conversations (id, title, project_id, workspace, model, mode, plan, summary, summary_up_to, created_at, updated_at, parent_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', id, title, c.projectId, c.workspace, c.model, c.mode, '[]', summary[0], summary[1], t, t, from);
      this.run(`INSERT INTO messages (id, conversation_id, seq, role, content, thinking, tool_calls, tool_call_id, tool_name, attachments, meta, pruned, created_at)
        SELECT lower(hex(randomblob(16))), ?, seq, role, content, thinking, tool_calls, tool_call_id, tool_name, attachments, meta, pruned, created_at FROM messages WHERE conversation_id = ? AND seq <= ? ORDER BY seq`, id, from, upTo);
    });
    return this.conversation(id);
  }
  importConversation(c: Pick<Conversation, 'id' | 'title' | 'favorite' | 'workspace' | 'createdAt' | 'updatedAt'>, messages: Pick<Message, 'role' | 'content' | 'thinking' | 'toolCalls' | 'toolCallId' | 'toolName' | 'meta' | 'createdAt'>[]) {
    this.tx(() => {
      this.run("INSERT INTO conversations (id, title, favorite, workspace, mode, created_at, updated_at) VALUES (?, ?, ?, ?, 'ask', ?, ?)", c.id, c.title, Number(c.favorite), c.workspace, c.createdAt, c.updatedAt);
      messages.forEach((m, i) => this.run('INSERT INTO messages (id, conversation_id, seq, role, content, thinking, tool_calls, tool_call_id, tool_name, meta, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', randomUUID(), c.id, i + 1, m.role, m.content, m.thinking, JSON.stringify(m.toolCalls), m.toolCallId, m.toolName, JSON.stringify(m.meta), m.createdAt));
    });
  }
  conversation(id: string): Conversation {
    const r = this.one('SELECT * FROM conversations WHERE id = ?', id);
    if (!r) throw new Error('This conversation no longer exists.');
    return toConversation(r);
  }
  hasConversation(id: string) { return !!this.one('SELECT 1 FROM conversations WHERE id = ?', id); }
  createConversation(c: Pick<Conversation, 'projectId' | 'workspace' | 'mode'> & { title?: string; id?: string }) {
    const id = c.id ?? randomUUID(); const t = now();
    this.run('INSERT INTO conversations (id, title, project_id, workspace, mode, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)', id, c.title ?? 'New conversation', c.projectId, c.workspace, c.mode, t, t);
    return this.conversation(id);
  }
  updateConversation(id: string, p: Partial<Conversation>, touch = false) {
    const cols: Record<string, [string, SQLInputValue]> = {};
    const put = (key: keyof Conversation, col: string, map: (v: any) => SQLInputValue = (v) => v) => { if (p[key] !== undefined) cols[key] = [col, map(p[key])]; };
    put('title', 'title'); put('projectId', 'project_id'); put('favorite', 'favorite', Number); put('workspace', 'workspace'); put('model', 'model'); put('mode', 'mode'); put('status', 'status');
    put('archived', 'archived', Number); put('plan', 'plan', JSON.stringify); put('summary', 'summary'); put('summaryUpTo', 'summary_up_to');
    const e = Object.values(cols);
    if (touch) e.push(['updated_at', now()]);
    if (e.length) this.run(`UPDATE conversations SET ${e.map(([c]) => `${c} = ?`).join(', ')} WHERE id = ?`, ...e.map(([, v]) => v), id);
    return this.conversation(id);
  }
  addTokens(id: string, input: number, output: number) { this.run('UPDATE conversations SET input_tokens = input_tokens + ?, output_tokens = output_tokens + ? WHERE id = ?', input, output, id); }
  deleteConversation(id: string) { this.tx(() => { this.run('DELETE FROM tool_log WHERE conversation_id = ?', id); this.run('DELETE FROM conversations WHERE id = ?', id); }); }
  /** After a crash or a forced quit nothing is running any more, so say so and let the user resume. */
  markInterrupted() { this.run("UPDATE conversations SET status = 'interrupted' WHERE status IN ('running', 'waiting', 'paused')"); }

  // Messages
  messages(conversationId: string, afterSeq = 0) { return this.all('SELECT * FROM messages WHERE conversation_id = ? AND seq > ? ORDER BY seq', conversationId, afterSeq).map(toMessage); }
  message(id: string) { const r = this.one('SELECT * FROM messages WHERE id = ?', id); return r ? toMessage(r) : null; }
  addMessage(m: Pick<Message, 'conversationId' | 'role' | 'content'> & Partial<Message>): Message {
    const id = m.id ?? randomUUID();
    this.run(`INSERT INTO messages (id, conversation_id, seq, role, content, thinking, tool_calls, tool_call_id, tool_name, attachments, meta, created_at)
      VALUES (?, ?, (SELECT COALESCE(MAX(seq), 0) + 1 FROM messages WHERE conversation_id = ?), ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id, m.conversationId, m.conversationId, m.role, m.content, m.thinking ?? '', JSON.stringify(m.toolCalls ?? []), m.toolCallId ?? null, m.toolName ?? null, JSON.stringify(m.attachments ?? []), JSON.stringify(m.meta ?? {}), now());
    return this.message(id)!;
  }
  updateMessage(id: string, p: Partial<Pick<Message, 'content' | 'thinking' | 'toolCalls' | 'meta'>>) {
    const m = this.message(id); if (!m) return null;
    this.run('UPDATE messages SET content = ?, thinking = ?, tool_calls = ?, meta = ? WHERE id = ?', p.content ?? m.content, p.thinking ?? m.thinking, JSON.stringify(p.toolCalls ?? m.toolCalls), JSON.stringify(p.meta ?? m.meta), id);
    return this.message(id);
  }
  pruneMessages(ids: string[]) { this.tx(() => { for (const id of ids) this.run('UPDATE messages SET pruned = 1 WHERE id = ?', id); }); }
  deleteMessagesFrom(conversationId: string, seq: number) {
    this.tx(() => {
      this.run('DELETE FROM messages WHERE conversation_id = ? AND seq >= ?', conversationId, seq);
      // A summary that covers deleted messages would keep describing them.
      this.run("UPDATE conversations SET summary = '', summary_up_to = 0 WHERE id = ? AND summary_up_to >= ?", conversationId, seq);
    });
  }

  // Memories
  memories(projectId?: string | null) {
    if (projectId === undefined) return this.all('SELECT * FROM memories ORDER BY updated_at DESC').map(toMemory);
    return this.all('SELECT * FROM memories WHERE project_id IS NULL OR project_id = ? ORDER BY updated_at DESC', projectId).map(toMemory);
  }
  saveMemory(m: { id?: string; category: MemoryCategory; projectId: string | null; content: string }) {
    const id = m.id ?? randomUUID();
    this.tx(() => {
      this.run('INSERT INTO memories VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET category = excluded.category, project_id = excluded.project_id, content = excluded.content, updated_at = excluded.updated_at', id, m.category, m.projectId, m.content, now(), now());
      this.run('DELETE FROM memories_fts WHERE id = ?', id);
      this.run('INSERT INTO memories_fts (id, content) VALUES (?, ?)', id, m.content);
    });
    return toMemory(this.one('SELECT * FROM memories WHERE id = ?', id)!);
  }
  deleteMemory(id: string) { this.tx(() => { this.run('DELETE FROM memories WHERE id = ?', id); this.run('DELETE FROM memories_fts WHERE id = ?', id); }); }
  searchMemories(match: string, projectId: string | null, limit: number): (Memory & { rank: number })[] {
    return this.all(`SELECT m.*, bm25(memories_fts) AS rank FROM memories_fts f JOIN memories m ON m.id = f.id
      WHERE memories_fts MATCH ? AND (m.project_id IS NULL OR m.project_id = ?) ORDER BY rank LIMIT ?`, match, projectId, limit).map((r) => ({ ...toMemory(r), rank: r.rank }));
  }

  // Activity log and file history
  log(e: Omit<LogEntry, 'id' | 'createdAt'>) { this.run('INSERT INTO tool_log (conversation_id, tool, detail, decision, ok, ms, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', e.conversationId, e.tool, e.detail, e.decision, Number(e.ok), e.ms, now()); }
  logs(limit = 300): LogEntry[] { return this.all('SELECT * FROM tool_log ORDER BY id DESC LIMIT ?', limit).map((r) => ({ id: r.id, conversationId: r.conversation_id, tool: r.tool, detail: r.detail, decision: r.decision, ok: !!r.ok, ms: r.ms, createdAt: r.created_at })); }
  clearLogs() { this.run('DELETE FROM tool_log'); }
  forgetBackups() { this.run('UPDATE file_changes SET backup = NULL'); }
  addChange(c: Omit<StoredChange, 'id' | 'createdAt' | 'reverted'>) {
    const id = randomUUID();
    this.run('INSERT INTO file_changes VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)', id, c.conversationId, c.path, c.kind, c.added, c.removed, c.backup, c.afterHash, now());
    return this.change(id)!;
  }
  change(id: string) { const r = this.one('SELECT * FROM file_changes WHERE id = ?', id); return r ? toChange(r) : null; }
  changes(conversationId: string) { return this.all('SELECT * FROM file_changes WHERE conversation_id = ? ORDER BY created_at, rowid', conversationId).map(toChange); }
  markReverted(id: string) { this.run('UPDATE file_changes SET reverted = 1 WHERE id = ?', id); }

  // Benchmarks
  benchmarks(): BenchmarkResult[] { return this.all('SELECT result FROM benchmarks ORDER BY created_at DESC').map((r) => json<BenchmarkResult | null>(r.result, null)).filter((x) => x !== null); }
  saveBenchmark(b: BenchmarkResult) { this.run('INSERT INTO benchmarks VALUES (?, ?, ?, ?)', b.id, b.model, b.createdAt, JSON.stringify(b)); }
  deleteBenchmark(id: string) { this.run('DELETE FROM benchmarks WHERE id = ?', id); }

  // Extensions
  mcpServers(): McpServerConfig[] { return this.all('SELECT * FROM mcp_servers').map((r) => json<McpServerConfig | null>(r.config, null)).filter((x) => x !== null); }
  saveMcpServer(c: McpServerConfig) { this.run('INSERT INTO mcp_servers VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET config = excluded.config', c.id, JSON.stringify(c)); }
  deleteMcpServer(id: string) { this.run('DELETE FROM mcp_servers WHERE id = ?', id); }
  customTools(): CustomTool[] { return this.all('SELECT * FROM custom_tools').map((r) => json<CustomTool | null>(r.config, null)).filter((x) => x !== null); }
  saveCustomTool(c: CustomTool) { this.run('INSERT INTO custom_tools VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET config = excluded.config', c.id, JSON.stringify(c)); }
  deleteCustomTool(id: string) { this.run('DELETE FROM custom_tools WHERE id = ?', id); }
  /** Paths of files attached to messages, of all conversations. */
  attachedFiles(): Set<string> { return new Set(this.all("SELECT attachments FROM messages WHERE attachments != '[]'").flatMap((r) => json<{ path: string }[]>(r.attachments, []).map((a) => a.path))); }
  schedules(): Schedule[] { return this.all('SELECT * FROM schedules').map((r) => json<Schedule | null>(r.config, null)).filter((x) => x !== null).sort((a, b) => a.nextRun - b.nextRun); }
  saveSchedule(s: Schedule) { this.run('INSERT INTO schedules VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET config = excluded.config', s.id, JSON.stringify(s)); }
  deleteSchedule(id: string) { this.run('DELETE FROM schedules WHERE id = ?', id); }
}
