import fs from 'node:fs';
import path from 'node:path';
import type { AppEvent, Attachment, Conversation, ConversationView, CustomTool, HardwareStatus, McpServerConfig, Memory, ModelTest, PermissionAnswer, PermissionMode, Project, Settings } from '@shared/types';
import { Agent } from './agent/agent';
import { memoryBlock, systemPrompt } from './agent/prompt';
import { attachmentText, ContextManager } from './context/manager';
import { Database } from './database/db';
import { McpManager } from './mcp/manager';
import { MemoryStore } from './memory/store';
import { CATALOG } from './models/catalog';
import { OllamaClient } from './models/ollama';
import { OllamaRuntime } from './models/runtime';
import { Broker, Cancelled } from './security/broker';
import { isSystemPath, realPath } from './security/paths';
import { hardware } from './services/hardware';
import { SettingsStore } from './services/settings';
import { BrowserService, browserTools } from './tools/browser';
import { customTool, validateCustomTool } from './tools/custom';
import { dataTools } from './tools/data';
import { filesystemTools } from './tools/filesystem';
import { FileHistory, publicChange } from './tools/history';
import { metaTools } from './tools/meta';
import { ProcessManager } from './tools/processes';
import { shellTools } from './tools/shell';
import { newSession, type Services, type SessionState, type Tool } from './tools/types';
import { webTools } from './tools/web';

export const BUILT_IN: Tool[] = [...filesystemTools, ...shellTools, ...webTools, ...browserTools, ...dataTools, ...metaTools];
const IMAGES = /\.(png|jpe?g|webp|gif|bmp)$/i;

export interface EngineOptions { dataDir: string; trash: (p: string) => Promise<void>; emit: (e: AppEvent) => void }

/** The whole assistant without any window. The app and the tests both use it through `api`. */
export class Engine {
  readonly db: Database; readonly settings: SettingsStore; readonly client: OllamaClient; readonly runtime: OllamaRuntime; readonly mcp: McpManager;
  private services: Services; private agent: Agent; private context: ContextManager;
  private states = new Map<string, SessionState>();
  private runs = new Map<string, { abort: AbortController; done: Promise<void> }>();
  private waits = new Map<string, { total: number; since: number; open: Set<string> }>();
  private pulls = new Map<string, AbortController>(); private installing: AbortController | null = null;
  private listeners = new Set<(e: AppEvent) => void>();

  constructor(private o: EngineOptions) {
    this.db = new Database(path.join(o.dataDir, 'hearth.db')); this.db.markInterrupted();
    this.settings = new SettingsStore(this.db, o.dataDir);
    const get = () => this.settings.get(); const emit = (e: AppEvent) => this.emit(e);
    this.client = new OllamaClient(get);
    this.runtime = new OllamaRuntime(get, this.client, emit, path.join(o.dataDir, 'logs', 'ollama.log'));
    this.mcp = new McpManager(this.db, emit);
    this.context = new ContextManager(this.db);
    this.services = {
      db: this.db, broker: new Broker(emit), memory: new MemoryStore(this.db), browser: new BrowserService(get), processes: new ProcessManager(emit, () => this.pythonPath()),
      history: new FileHistory(this.db, path.join(o.dataDir, 'backups'), emit, o.trash), settings: get, emit, dataDir: o.dataDir, trash: o.trash,
    };
    this.agent = new Agent({
      services: this.services, client: this.client, context: this.context, tools: () => this.tools(), state: (id) => this.state(id),
      system: (c) => systemPrompt(c, get(), this.db.project(c.projectId), this.python()), waited: (id) => this.waited(id),
    });
  }
  on(fn: (e: AppEvent) => void) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  private emit(e: AppEvent) {
    if (e.type === 'permission' || e.type === 'question') {
      const id = e.request.conversationId; const w = this.waits.get(id) ?? { total: 0, since: 0, open: new Set() };
      if (!w.open.size) w.since = Date.now();
      w.open.add(e.request.id); this.waits.set(id, w); this.setStatus(id, 'waiting');
    } else if (e.type === 'request-closed') {
      for (const [id, w] of this.waits) if (w.open.delete(e.id) && !w.open.size) { w.total += Date.now() - w.since; if (this.runs.has(id)) this.setStatus(id, 'running'); }
    }
    this.o.emit(e); this.listeners.forEach((l) => l(e));
  }
  private waited(id: string) { const w = this.waits.get(id); return w ? w.total + (w.open.size ? Date.now() - w.since : 0) : 0; }
  private setStatus(id: string, status: Conversation['status']) { if (this.db.hasConversation(id)) this.emit({ type: 'conversation', conversation: this.db.updateConversation(id, { status }) }); }
  private python() { try { return String(JSON.parse(fs.readFileSync(path.join(this.o.dataDir, 'environment.json'), 'utf8')).pythonExe ?? ''); } catch { return ''; } }
  /** Puts the Python found by the install script first, because Windows ships a fake python.exe that only opens the Store. */
  private pythonPath(): Record<string, string> {
    const exe = this.python(); if (!exe || !fs.existsSync(exe)) return {};
    const key = Object.keys(process.env).find((k) => k.toLowerCase() === 'path') ?? 'Path'; const dir = path.dirname(exe);
    return { [key]: [dir, path.join(dir, 'Scripts'), process.env[key]].filter(Boolean).join(';') };
  }
  tools(): Tool[] { const s = this.settings.get(); return [...BUILT_IN.filter((t) => !t.hidden?.(s)), ...this.db.customTools().filter((t) => t.enabled).map(customTool), ...this.mcp.tools()]; }

  /** After a restart, files this conversation created are still known from the history, so they can be edited without reading them all again. */
  private state(id: string): SessionState {
    let s = this.states.get(id);
    if (!s) { s = newSession(); for (const c of this.db.changes(id)) if (c.kind === 'created' && !c.reverted) s.created.add(c.path.toLowerCase()); this.states.set(id, s); }
    return s;
  }
  async shutdown() {
    for (const r of this.runs.values()) r.abort.abort();
    this.pulls.forEach((p) => p.abort()); this.installing?.abort();
    await Promise.all([...this.runs.values()].map((r) => r.done));
    await Promise.allSettled([this.services.processes.stopAll(), this.services.browser.close(), this.mcp.stopAll()]);
    await this.runtime.stop(); this.db.close();
  }

  private startRun(id: string) {
    if (this.runs.has(id)) throw new Error('The assistant is already working in this conversation.');
    const abort = new AbortController();
    const work = async () => {
      let status: Conversation['status'] = 'idle';
      try {
        this.setStatus(id, 'running');
        const rt = await this.runtime.start();
        if (rt.state !== 'running') throw new Error(rt.state === 'missing' ? 'The local AI runtime is not installed. Open Settings, then Models.' : rt.error || 'The local AI runtime could not be started.');
        const model = this.db.conversation(id).model ?? this.settings.get().model;
        if (!(await this.client.list()).some((m) => m.name === model || m.name === `${model}:latest`)) throw new Error(`The model ${model} is not downloaded. Open Settings, then Models.`);
        if ((await this.agent.run(id, abort.signal)) === 'limit') status = 'interrupted';
      } catch (e) {
        status = 'interrupted';
        if (!(e instanceof Cancelled) && !abort.signal.aborted) this.emit({ type: 'error', conversationId: id, message: (e as Error).message });
      } finally {
        this.runs.delete(id); this.waits.delete(id);
        this.emit({ type: 'activity', conversationId: id, text: '' });
        if (this.db.hasConversation(id)) { this.db.updateConversation(id, {}, true); this.setStatus(id, status); this.emit({ type: 'conversations' }); }
      }
    };
    const entry = { abort, done: Promise.resolve() }; this.runs.set(id, entry); entry.done = work();
  }
  private async stopRun(id: string) { const r = this.runs.get(id); if (r) { r.abort.abort(); await r.done; } }
  /** Resolves when the assistant is no longer working in the conversation. */
  async idle(id: string) { await this.runs.get(id)?.done; }
  private notRunning(id: string) { if (this.runs.has(id)) throw new Error('Stop the assistant first.'); }
  private defaultWorkspace(projectId: string | null) {
    const dir = this.db.project(projectId)?.path ?? this.settings.get().workspaceRoot; fs.mkdirSync(dir, { recursive: true }); return realPath(dir);
  }
  private checkFolder(dir: string) {
    const p = realPath(dir); if (!path.isAbsolute(dir) || !fs.existsSync(p) || !fs.statSync(p).isDirectory()) throw new Error('Choose an existing folder.');
    if (isSystemPath(p) || p.toLowerCase() === realPath(process.env.USERPROFILE ?? p).toLowerCase() || path.dirname(realPath(process.env.USERPROFILE ?? 'C:\\Users\\x')).toLowerCase() === p.toLowerCase()) throw new Error('This folder is too broad or belongs to Windows. Choose a more specific folder.');
    return p;
  }
  private attach(files: string[], id: string): Attachment[] {
    return files.slice(0, 20).map((f) => {
      const p = realPath(f); const st = fs.statSync(p); if (!st.isFile()) throw new Error(`${path.basename(f)} is not a file.`);
      const head = Buffer.alloc(Math.min(8000, st.size)); const fd = fs.openSync(p, 'r'); try { fs.readSync(fd, head, 0, head.length, 0); } finally { fs.closeSync(fd); }
      const kind: Attachment['kind'] = IMAGES.test(p) ? 'image' : /\.pdf$/i.test(p) ? 'document' : head.includes(0) ? 'other' : 'text';
      if (kind === 'image' && st.size > 15 * 1048576) throw new Error(`${path.basename(p)} is larger than 15 MB.`);
      this.state(id).grantedFiles.add(p.toLowerCase());
      return { name: path.basename(p), path: p, kind, size: st.size };
    });
  }

  readonly api = {
    getSettings: async () => this.settings.get(),
    updateSettings: async (patch: Partial<Settings>) => {
      if (patch.extraFolders) patch.extraFolders = patch.extraFolders.map((f) => this.checkFolder(f));
      if (patch.workspaceRoot) { fs.mkdirSync(patch.workspaceRoot, { recursive: true }); patch.workspaceRoot = this.checkFolder(patch.workspaceRoot); }
      const before = this.settings.get(); const s = this.settings.update(patch);
      if (before.modelsDir !== s.modelsDir || before.ollamaExe !== s.ollamaExe || before.ollamaUrl !== s.ollamaUrl) void this.runtime.restart();
      return s;
    },

    listConversations: async (search?: string) => this.db.conversations(search),
    openConversation: async (id: string): Promise<ConversationView> => {
      const c = this.db.conversation(id); const s = this.settings.get(); const state = this.state(id);
      const schemas = JSON.stringify(this.tools().map((t) => ({ name: t.name, description: t.description, parameters: t.parameters })));
      const { usage } = this.context.build(c, systemPrompt(c, s, this.db.project(c.projectId), ''), schemas, { numCtx: s.numCtx, budget: Math.floor(s.numCtx * s.contextBudget) - Math.min(2048, Math.floor(s.numCtx * 0.1)) }, c.model ?? s.model);
      return { conversation: c, messages: this.db.messages(id).filter((m) => !m.meta.hidden), changes: this.db.changes(id).map(publicChange), processes: this.services.processes.list(id), usage, hosts: [...state.hosts], ...this.services.broker.pending(id) };
    },
    createConversation: async (p: { projectId?: string | null; workspace?: string; mode?: PermissionMode } = {}) => {
      const c = this.db.createConversation({ projectId: p.projectId ?? null, workspace: p.workspace ? this.checkFolder(p.workspace) : this.defaultWorkspace(p.projectId ?? null), mode: p.mode ?? this.settings.get().mode });
      this.emit({ type: 'conversations' }); return c;
    },
    updateConversation: async (id: string, p: Partial<Pick<Conversation, 'title' | 'favorite' | 'mode' | 'model' | 'projectId' | 'workspace'>>) => {
      const patch: Partial<Conversation> = {};
      if (typeof p.title === 'string' && p.title.trim()) patch.title = p.title.trim().slice(0, 120);
      if (typeof p.favorite === 'boolean') patch.favorite = p.favorite;
      if (p.mode && ['ask', 'auto', 'readonly'].includes(p.mode)) { patch.mode = p.mode; this.services.broker.clearRules(id); }
      if (p.model !== undefined) patch.model = p.model;
      if (p.projectId !== undefined) { this.notRunning(id); patch.projectId = p.projectId; patch.workspace = this.defaultWorkspace(p.projectId); }
      if (p.workspace) { this.notRunning(id); patch.workspace = this.checkFolder(p.workspace); }
      const c = this.db.updateConversation(id, patch); this.emit({ type: 'conversation', conversation: c }); this.emit({ type: 'conversations' }); return c;
    },
    deleteConversation: async (id: string) => {
      await this.stopRun(id); await this.services.processes.stopAll(id); await this.services.browser.closeSession(id);
      this.services.history.purge(id); this.services.broker.clearRules(id); this.states.delete(id); this.db.deleteConversation(id); this.emit({ type: 'conversations' });
    },

    sendMessage: async (id: string, text: string, files: string[] = []) => {
      this.notRunning(id); const c = this.db.conversation(id); if (!text.trim() && !files.length) throw new Error('Write a message first.');
      const attachments = this.attach(files, id); const first = this.db.messages(id).length === 0;
      const memory = this.settings.get().memoryEnabled ? memoryBlock(this.services.memory.relevant(text, c.projectId)) : '';
      const context = [memory, attachmentText(attachments)].filter(Boolean).join('\n\n');
      const m = this.db.addMessage({ conversationId: id, role: 'user', content: text.trim(), attachments, meta: context ? { context } : {} });
      if (first && c.title === 'New conversation') { const t = (text.trim() || attachments[0].name).split('\n')[0]; this.db.updateConversation(id, { title: t.length > 60 ? `${t.slice(0, 60).replace(/\s+\S*$/, '')}...` : t }); }
      this.emit({ type: 'message', message: m }); this.db.updateConversation(id, {}, true); this.emit({ type: 'conversations' });
      this.startRun(id);
    },
    stop: async (id: string) => this.stopRun(id),
    resume: async (id: string) => {
      this.notRunning(id); const last = this.db.messages(id).at(-1); if (!last) throw new Error('There is nothing to continue.');
      if (last.role === 'assistant' && !last.toolCalls.length) this.db.addMessage({ conversationId: id, role: 'user', content: 'Continue from where you stopped.', meta: { hidden: true } });
      this.startRun(id);
    },
    regenerate: async (id: string) => {
      this.notRunning(id); const all = this.db.messages(id); const u = all.findLast((m) => m.role === 'user' && !m.meta.hidden); if (!u) throw new Error('There is nothing to answer.');
      this.db.deleteMessagesFrom(id, u.seq + 1); this.startRun(id);
    },
    editMessage: async (id: string, messageId: string, text: string) => {
      this.notRunning(id); const m = this.db.message(messageId); if (!m || m.conversationId !== id || m.role !== 'user') throw new Error('Only your own messages can be edited.');
      if (!text.trim()) throw new Error('Write a message first.');
      this.db.deleteMessagesFrom(id, m.seq + 1); this.db.updateMessage(messageId, { content: text.trim() }); this.startRun(id);
    },
    compact: async (id: string) => {
      this.notRunning(id); const c = this.db.conversation(id); const s = this.settings.get(); const model = c.model ?? s.model; const abort = new AbortController();
      if ((await this.runtime.start()).state !== 'running') throw new Error('The local AI runtime is not running.');
      const work = this.context.prepare(id, systemPrompt(c, s, this.db.project(c.projectId), this.python()), '[]', { numCtx: s.numCtx, budget: Math.floor(s.numCtx * s.contextBudget) }, model,
        async (p) => (await this.client.chat({ model, messages: [{ role: 'user', content: p }], think: false, numCtx: s.numCtx, maxOutput: 1800, temperature: 0.2, topP: 0.9, keepAliveMin: s.keepAliveMin }, abort.signal, () => undefined)).content,
        (text) => this.emit({ type: 'activity', conversationId: id, text }), true);
      const done = work.then(() => undefined, () => undefined).then(() => { this.runs.delete(id); this.emit({ type: 'activity', conversationId: id, text: '' }); this.setStatus(id, 'idle'); });
      this.runs.set(id, { abort, done }); this.setStatus(id, 'running');
      const r = await work; await done; const gone = new Set(r.forgotten); for (const v of this.state(id).seen.values()) if (gone.has(v.callId)) v.range = 'gone';
      return (await this.api.openConversation(id)).usage;
    },
    answerPermission: async (id: string, a: PermissionAnswer) => this.services.broker.answerPermission(id, a),
    answerQuestions: async (id: string, answers: string[]) => this.services.broker.answerQuestions(id, answers),
    revertChange: async (id: string) => { const c = await this.services.history.revert(id); this.state(c.conversationId).seen.delete(c.path.toLowerCase()); return c; },
    changeDiff: async (id: string) => this.services.history.diff(id),
    stopProcess: async (id: string) => this.services.processes.stop(id),

    listProjects: async () => this.db.projects(),
    saveProject: async (p: Partial<Project> & { name: string; path: string }) => { if (!p.name.trim()) throw new Error('Give the project a name.'); return this.db.saveProject({ ...p, name: p.name.trim(), path: this.checkFolder(p.path) }); },
    deleteProject: async (id: string) => { this.db.deleteProject(id); this.emit({ type: 'conversations' }); },

    listMemories: async () => this.db.memories(),
    saveMemory: async (m: Pick<Memory, 'category' | 'projectId' | 'content'> & { id?: string }) => { if (!m.content.trim()) throw new Error('The memory is empty.'); return m.id ? this.db.saveMemory({ ...m, content: m.content.trim() }) : this.services.memory.save(m.category, m.content, m.projectId).memory; },
    deleteMemory: async (id: string) => this.db.deleteMemory(id),

    runtimeStatus: async () => this.runtime.get(),
    startRuntime: async () => this.runtime.start(),
    restartRuntime: async () => this.runtime.restart(),
    installRuntime: async () => {
      this.installing = new AbortController(); const target = path.join(this.o.dataDir, 'runtime', 'ollama');
      await this.runtime.install(target, this.installing.signal); this.settings.update({ ollamaExe: path.join(target, 'ollama.exe') }); return this.runtime.start();
    },
    cancelInstall: async () => this.installing?.abort(),
    hardware: async (): Promise<HardwareStatus> => hardware(this.runtime.get().state === 'running' ? await this.client.loaded().catch(() => []) : []),
    catalog: async () => CATALOG,
    listModels: async () => (await this.client.version()) ? this.client.list() : [],
    modelDetails: async (name: string) => this.client.show(name),
    pullModel: async (name: string) => {
      name = name.trim(); if (!/^[\w.-]+(\/[\w.-]+)*(:[\w.-]+)?$/.test(name)) throw new Error('This is not a valid model name.');
      if (/cloud$/i.test(name)) throw new Error('Cloud models run on other computers and are not allowed here.');
      if (this.pulls.has(name)) throw new Error('This model is already being downloaded.');
      if ((await this.runtime.start()).state !== 'running') throw new Error('The local AI runtime is not running.');
      const abort = new AbortController(); this.pulls.set(name, abort); let last = 0;
      void this.client.pull(name, (status, completed, total) => { if (Date.now() - last > 250) { last = Date.now(); this.emit({ type: 'pull', model: name, status, completed, total, done: false, error: '' }); } }, abort.signal)
        .then(() => this.emit({ type: 'pull', model: name, status: 'success', completed: 1, total: 1, done: true, error: '' }), (e) => this.emit({ type: 'pull', model: name, status: '', completed: 0, total: 0, done: true, error: abort.signal.aborted ? 'Cancelled' : (e as Error).message }))
        .finally(() => this.pulls.delete(name));
    },
    cancelPull: async (name: string) => this.pulls.get(name.trim())?.abort(),
    deleteModel: async (name: string) => this.client.remove(name),
    unloadModel: async (name: string) => this.client.unload(name),
    testModel: async (name: string): Promise<ModelTest> => { if ((await this.runtime.start()).state !== 'running') throw new Error('The local AI runtime is not running.'); return this.client.test(name, AbortSignal.timeout(600000)); },

    listMcp: async () => this.mcp.list(),
    saveMcp: async (c: Omit<McpServerConfig, 'id'> & { id?: string }) => this.mcp.save(c),
    deleteMcp: async (id: string) => this.mcp.remove(id),
    reconnectMcp: async (id: string) => this.mcp.connect(id),
    approveMcpTool: async (id: string, tool: string, approved: boolean) => this.mcp.approve(id, tool, approved),
    listCustomTools: async () => this.db.customTools(),
    saveCustomTool: async (t: CustomTool) => {
      const id = t.id || crypto.randomUUID(); const taken = new Set([...BUILT_IN.map((x) => x.name), ...this.db.customTools().filter((x) => x.id !== id).map((x) => x.name)]);
      await validateCustomTool(t, taken); this.db.saveCustomTool({ ...t, id });
    },
    deleteCustomTool: async (id: string) => this.db.deleteCustomTool(id),
    listTools: async () => this.tools().map((t) => ({ name: t.name, description: t.description, readOnly: !!t.readOnly })),
    listLogs: async () => this.db.logs(),
  };
}
export type Api = Engine['api'];
