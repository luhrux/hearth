import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Appearance, Asset } from '@shared/appearance';
import type { BenchmarkResult, BenchPart, HardwareReport, Recommendations } from '@shared/platform';
import { isBusy, type AppEvent, type Attachment, type Conversation, type ConversationView, type CustomTool, type FoundMessage, type HardwareStatus, type McpServerConfig, type Memory, type ModelTest, type PermissionAnswer, type PermissionMode, type Project, type ProjectPage, type ServerStatus, type Settings, type StoragePart, type ToolRule, type UpdateWay } from '@shared/types';
import { Agent } from './agent/agent';
import { memoryBlock, systemPrompt } from './agent/prompt';
import { attachmentText, ContextManager } from './context/manager';
import { Database } from './database/db';
import { McpManager } from './mcp/manager';
import { MemoryStore } from './memory/store';
import { ModelHub } from './models/backend';
import { benchSeconds, runBenchmark } from './models/benchmark';
import { CATALOG, CATALOG_DATE, describeInstalled } from './models/catalog';
import { OllamaClient } from './models/ollama';
import { OpenAiClient } from './models/openai';
import { hardwareKey, recommend } from './models/recommend';
import { OllamaRuntime } from './models/runtime';
import { fold, ollamaIn } from './platform/os';
import { Remote } from './remote/server';
import { Broker, Cancelled } from './security/broker';
import { isInside, isSystemPath, realPath } from './security/paths';
import { AppearanceStore } from './services/appearance';
import { HardwareService } from './services/hardware';
import { ProjectIndex } from './services/projectindex';
import { Pictures } from './services/pictures';
import { Listener } from './services/listen';
import { testMedia, transcribe } from './services/media';
import { cleanRules, SettingsStore } from './services/settings';
import { Updates } from './services/updates';
import { exportJson, exportMarkdown, importConversations, storageParts } from './services/transfer';
import { BrowserService, browserTools } from './tools/browser';
import { customTool, validateCustomTool } from './tools/custom';
import { dataTools } from './tools/data';
import { desktopTools } from './tools/desktop';
import { scheduleTools } from './tools/schedule';
import { localTime, nextRun } from './services/schedule';
import { DOCUMENTS, documentTools } from './tools/documents';
import { filesystemTools } from './tools/filesystem';
import { FileHistory, publicChange } from './tools/history';
import { metaTools } from './tools/meta';
import { ProcessManager } from './tools/processes';
import { shellTools } from './tools/shell';
import { newSession, type Host, type Services, type SessionState, type Tool } from './tools/types';
import { webTools } from './tools/web';

export const BUILT_IN: Tool[] = [...filesystemTools, ...shellTools, ...webTools, ...browserTools, ...dataTools, ...documentTools, ...desktopTools, ...scheduleTools, ...metaTools];
const IMAGES = /\.(png|jpe?g|webp|gif|bmp)$/i;

export interface EngineOptions { dataDir: string; trash: (p: string) => Promise<void>; emit: (e: AppEvent) => void; host?: Host; app?: { version: string; way: UpdateWay; /** The folder the installer looks after. */ programDir?: string }; /** The built interface, for remote access. */ webRoot?: string; remote?: Partial<ConstructorParameters<typeof Remote>[0]> }

/** The whole assistant without any window. The app and the tests both use it through `api`. */
export class Engine {
  readonly db: Database; readonly settings: SettingsStore; readonly client: OllamaClient; readonly runtime: OllamaRuntime; readonly mcp: McpManager; readonly models: ModelHub; readonly hardware: HardwareService; readonly appearance: AppearanceStore; readonly updates: Updates; readonly pictures: Pictures; readonly listener: Listener; readonly remote: Remote;
  private services: Services; private agent: Agent; private context: ContextManager;
  private states = new Map<string, SessionState>();
  private runs = new Map<string, { abort: AbortController; done: Promise<void> }>();
  private pauses = new Map<string, { go: () => void; wait: Promise<void> }>();
  private waits = new Map<string, { total: number; since: number; open: Set<string> }>();
  private pulls = new Map<string, AbortController>(); private installing: AbortController | null = null; private trying: AbortController | null = null; private bench: { model: string; abort: AbortController; done: Promise<void> } | null = null;
  private listeners = new Set<(e: AppEvent) => void>();
  /** What the model has written so far of the answer it is working on, for a window or phone that opens the conversation in the middle of it. */
  private live = new Map<string, { id: string; content: string; thinking: string }>();

  constructor(private o: EngineOptions) {
    this.db = new Database(path.join(o.dataDir, 'hearth.db')); this.db.markInterrupted();
    this.settings = new SettingsStore(this.db, o.dataDir);
    const get = () => this.settings.get(); const emit = (e: AppEvent) => this.emit(e);
    this.client = new OllamaClient(get);
    this.appearance = new AppearanceStore(o.dataDir); const log = path.join(o.dataDir, 'logs', 'ollama.log'); this.runtime = new OllamaRuntime(get, this.client, emit, log);
    this.models = new ModelHub(this.client, new OpenAiClient(get)); this.hardware = new HardwareService(get, log);
    this.mcp = new McpManager(this.db, emit, o.host); this.updates = new Updates({ ...(o.app ?? { version: '0.0.0', way: 'manual' }), dataDir: o.dataDir, emit });
    this.listener = new Listener({ dataDir: o.dataDir, settings: get, emit, free: (dir) => this.hardware.freeSpace(dir) });
    this.pictures = new Pictures({
      dataDir: o.dataDir, settings: get, emit, free: (dir) => this.hardware.freeSpace(dir), makeRoom: () => this.makeRoom(),
      hardware: async () => { const used = (await this.hardware.report()).gpus.filter((g) => g.use !== 'no'); return { gpu: used.length > 0, vramGb: Math.max(0, ...used.map((g) => g.vramTotal)) / 1024 ** 3 }; },
    });
    this.context = new ContextManager(this.db, o.host?.shrink);
    const api = this.api as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>;
    this.remote = new Remote({
      dataDir: o.dataDir, webRoot: () => o.webRoot ?? null, version: o.app?.version ?? '0.0.0', emit, on: (fn) => this.on(fn), attached: () => this.db.attachedFiles(),
      call: async (name, args) => { if (!Object.hasOwn(api, name)) throw new Error('Unknown request.'); return api[name](...args); }, ...o.remote,
    });
    this.services = {
      host: o.host ?? {},
      db: this.db, broker: new Broker(emit), memory: new MemoryStore(this.db), browser: new BrowserService(get), processes: new ProcessManager(emit, () => this.pythonPath()),
      pictures: this.pictures, listener: this.listener, index: new ProjectIndex(path.join(o.dataDir, 'index.db')), history: new FileHistory(this.db, path.join(o.dataDir, 'backups'), emit, o.trash), settings: get, emit, dataDir: o.dataDir, trash: o.trash,
    };
    this.clock.unref?.(); this.firstTick.unref?.(); if (this.remote.config.enabled) void this.remote.apply();
    this.agent = new Agent({
      services: this.services, client: this.models, context: this.context, tools: (c) => this.tools(c), state: (id) => this.state(id), rule: (c, tool) => this.rule(c, tool), gate: (id, signal) => this.gate(id, signal),
      system: (c, able) => systemPrompt(c, get(), this.db.project(c.projectId), this.python(), able, this.paints()), waited: (id) => this.waited(id),
    });
  }
  private clock = setInterval(() => void this.tickSchedules(), 20000);
  private firstTick = setTimeout(() => void this.tickSchedules(), 5000);
  private closed = false;
  private ticking = false;
  /** Shows the reminders and starts the tasks whose time has come. Missed reminders are still shown; a task that is more than 12 hours late is skipped and reported instead. */
  async tickSchedules(now = Date.now()) {
    if (this.ticking || this.closed) return; this.ticking = true;
    try {
      for (const s of this.db.schedules()) {
        if (s.nextRun > now) continue; const late = now - s.nextRun > 12 * 3600000;
        if (s.kind === 'reminder') this.emit({ type: 'reminder', text: late ? `${s.text} (missed: ${localTime(s.nextRun)})` : s.text, conversationId: null });
        else if (late) this.emit({ type: 'reminder', text: `A scheduled task did not run because Hearth was closed at ${localTime(s.nextRun)}: ${s.text}`, conversationId: s.conversationId });
        else {
          let id = s.conversationId && this.db.hasConversation(s.conversationId) && !this.db.conversation(s.conversationId).archived ? s.conversationId : null;
          // A conversation where the assistant is busy gets the task five minutes later.
          if (id && this.runs.has(id)) { this.db.saveSchedule({ ...s, nextRun: now + 300000 }); continue; }
          try {
            if (!id) id = (await this.api.createConversation({ workspace: s.workspace }).catch(() => this.api.createConversation())).id;
            s.conversationId = id; await this.api.sendMessage(id, `Scheduled task: ${s.text}`);
          } catch (e) { this.emit({ type: 'reminder', text: `A scheduled task could not start: ${(e as Error).message}`, conversationId: id }); }
        }
        const next = nextRun(s, now); if (next === null) this.db.deleteSchedule(s.id); else this.db.saveSchedule({ ...s, nextRun: next, lastRun: now });
        this.emit({ type: 'schedules' });
      }
    } finally { this.ticking = false; }
  }
  on(fn: (e: AppEvent) => void) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  private emit(e: AppEvent) {
    if (e.type === 'permission' || e.type === 'question') {
      this.startWait(e.request.conversationId, e.request.id, 'waiting');
    } else if (e.type === 'request-closed') this.endWait(e.id);
    else if (e.type === 'delta') { const l = this.live.get(e.conversationId); this.live.set(e.conversationId, l?.id === e.messageId ? { id: l.id, content: l.content + e.content, thinking: l.thinking + e.thinking } : { id: e.messageId, content: e.content, thinking: e.thinking }); }
    else if (e.type === 'message' && this.live.get(e.message.conversationId)?.id === e.message.id) this.live.delete(e.message.conversationId);
    this.o.emit(e); this.listeners.forEach((l) => l(e));
  }
  private startWait(id: string, token: string, status: 'waiting' | 'paused') {
    const w = this.waits.get(id) ?? { total: 0, since: 0, open: new Set() }; if (!w.open.size) w.since = Date.now();
    w.open.add(token); this.waits.set(id, w); this.setStatus(id, status);
  }
  private endWait(token: string) { for (const [id, w] of this.waits) if (w.open.delete(token) && !w.open.size) { w.total += Date.now() - w.since; if (this.runs.has(id)) this.setStatus(id, 'running'); } }
  /** The agent passes here before every step and every tool. While a task is paused it waits, and the time does not count. */
  private async gate(id: string, signal: AbortSignal) {
    const p = this.pauses.get(id); if (!p) return; const token = `pause:${id}`; this.startWait(id, token, 'paused'); this.emit({ type: 'activity', conversationId: id, text: 'Paused' });
    let stop = () => undefined as void; const stopped = new Promise<void>((r) => { stop = r; signal.addEventListener('abort', stop); if (signal.aborted) r(); });
    await Promise.race([p.wait, stopped]); signal.removeEventListener('abort', stop); this.endWait(token); if (signal.aborted) throw new Cancelled();
  }
  /** Rules of the project come before the general ones. */
  private rule(c: Conversation | undefined, tool: string): ToolRule | undefined { return (c && this.db.project(c.projectId)?.settings.toolRules[tool]) ?? this.settings.get().toolRules[tool]; }
  private waited(id: string) { const w = this.waits.get(id); return w ? w.total + (w.open.size ? Date.now() - w.since : 0) : 0; }
  private setStatus(id: string, status: Conversation['status']) { if (this.db.hasConversation(id)) this.emit({ type: 'conversation', conversation: this.db.updateConversation(id, { status }) }); }
  private python() { try { return String(JSON.parse(fs.readFileSync(path.join(this.o.dataDir, 'environment.json'), 'utf8')).pythonExe ?? ''); } catch { return ''; } }
  /** Puts the Python found by the install script first, because Windows ships a fake python.exe that only opens the Store. */
  private pythonPath(): Record<string, string> {
    const exe = this.python(); if (!exe || !fs.existsSync(exe)) return {};
    const key = Object.keys(process.env).find((k) => k.toLowerCase() === 'path') ?? 'Path'; const dir = path.dirname(exe);
    return { [key]: [dir, path.join(dir, 'Scripts'), process.env[key]].filter(Boolean).join(path.delimiter) };
  }
  private allTools(c?: Conversation): Tool[] { const s = this.settings.get(); const x = { painter: this.pictures.ready(), listener: this.listener.ready(), host: this.o.host ?? {} }; return [...BUILT_IN.filter((t) => !t.hidden?.(s, c, x)), ...this.db.customTools().filter((t) => t.enabled).map(customTool), ...this.mcp.tools()]; }
  tools(c?: Conversation): Tool[] { return this.allTools(c).filter((t) => this.rule(c, t.name) !== 'off'); }

  private paints() { return !!this.settings.get().imageUrl || this.pictures.ready(); }
  /** The chat model fills most of the graphics memory, so it is unloaded before a picture is made. */
  private async makeRoom() {
    if (this.runtime.get().state !== 'running') return; for (const m of await this.client.loaded()) await this.client.unload(m.name);
    for (let i = 0; i < 40 && (await this.client.loaded()).length; i++) await new Promise((r) => setTimeout(r, 250));
  }

  /** After a restart, files this conversation created are still known from the history, so they can be edited without reading them all again. */
  private state(id: string): SessionState {
    let s = this.states.get(id);
    if (!s) { s = newSession(); for (const c of this.db.changes(id)) if (c.kind === 'created' && !c.reverted) s.created.add(fold(c.path)); this.states.set(id, s); }
    return s;
  }
  async shutdown() {
    clearInterval(this.clock); clearTimeout(this.firstTick); this.closed = true; await this.remote.stop();
    for (const r of this.runs.values()) r.abort.abort();
    this.pulls.forEach((p) => p.abort()); this.installing?.abort(); this.updates.cancel(); this.bench?.abort.abort(); await this.pictures.stop(); await this.listener.stop();
    await Promise.all([...[...this.runs.values()].map((r) => r.done), this.bench?.done]);
    await Promise.allSettled([this.services.processes.stopAll(), this.services.browser.close(), this.mcp.stopAll()]);
    await this.runtime.stop(); this.services.index.close(); this.db.close();
  }

  private startRun(id: string) {
    if (this.runs.has(id)) throw new Error('The assistant is already working in this conversation.');
    if (this.bench) throw new Error('A benchmark is running. Wait until it is finished, or cancel it in the model center.');
    const abort = new AbortController();
    const work = async () => {
      let status: Conversation['status'] = 'idle';
      try {
        this.setStatus(id, 'running');
        await this.ready(this.db.conversation(id).model ?? this.settings.get().model);
        if ((await this.agent.run(id, abort.signal)) === 'limit') status = 'interrupted';
      } catch (e) {
        status = 'interrupted';
        if (!(e instanceof Cancelled) && !abort.signal.aborted) this.emit({ type: 'error', conversationId: id, message: (e as Error).message });
      } finally {
        this.runs.delete(id); this.waits.delete(id); this.pauses.delete(id); this.live.delete(id);
        this.emit({ type: 'activity', conversationId: id, text: '' });
        if (this.db.hasConversation(id)) {
          this.db.updateConversation(id, {}, true); this.setStatus(id, status); this.emit({ type: 'conversations' });
          const last = this.db.messages(id).filter((m) => m.role === 'assistant' && m.content.trim()).at(-1)?.content.replace(/[#*_`>|]/g, '').replace(/\s+/g, ' ').trim() ?? '';
          if (!abort.signal.aborted) this.emit({ type: 'done', conversationId: id, title: this.db.conversation(id).title, text: last.slice(0, 160), ok: status === 'idle' });
        }
      }
    };
    const entry = { abort, done: Promise.resolve() }; this.runs.set(id, entry); entry.done = work();
  }
  /** Makes sure the program behind a model is running and the model is there. */
  private async ready(model: string) {
    if (!this.models.isServer(model)) { const rt = await this.runtime.start(); if (rt.state !== 'running') throw new Error(rt.state === 'missing' ? 'The local AI runtime is not installed. Open Models to install it.' : rt.error || 'The local AI runtime could not be started.'); }
    if (!(await this.models.list()).some((m) => m.name === model || m.name === `${model}:latest`)) throw new Error(this.models.isServer(model) ? `The model server does not offer ${model.slice(7)}. Check that it is running.` : `The model ${model} is not downloaded. Open Models to download it or choose another one.`);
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
    const home = fold(realPath(os.homedir())); if (isSystemPath(p) || fold(p) === home || fold(p) === path.dirname(home)) throw new Error('This folder is too broad or belongs to the system. Choose a more specific folder.');
    this.notInProgram(p); return p;
  }
  private inProgram(dir: string) { const own = this.o.app?.programDir; return !!own && isInside(realPath(dir), realPath(own)); }
  private notInProgram(dir: string) { if (this.inProgram(dir)) throw new Error('This folder belongs to the program itself, which is replaced by updates. Choose a folder outside of it.'); }
  /** Tells the model where in the project to look first. Only places are sent, so it costs almost nothing. */
  private async projectHints(c: Conversation, text: string) {
    const p = this.db.project(c.projectId); if (!p || text.trim().length < 12) return '';
    try {
      const root = realPath(p.path); await this.services.index.update(p.id, root, 1500); const hits = this.services.index.search(p.id, text, 5);
      return hits.length ? `<project_places>\nPlaces in the project that may belong to this request, found by their words. Read only what you need.\n${hits.map((h) => `- ${h.path} lines ${h.from}-${h.to}`).join('\n')}\n</project_places>` : '';
    } catch { return ''; }
  }
  private attach(files: string[], id: string): Attachment[] {
    return files.slice(0, 20).map((f) => {
      const p = realPath(f); const st = fs.statSync(p); if (!st.isFile()) throw new Error(`${path.basename(f)} is not a file.`);
      const head = Buffer.alloc(Math.min(8000, st.size)); const fd = fs.openSync(p, 'r'); try { fs.readSync(fd, head, 0, head.length, 0); } finally { fs.closeSync(fd); }
      const kind: Attachment['kind'] = IMAGES.test(p) ? 'image' : DOCUMENTS.test(p) ? 'document' : head.includes(0) ? 'other' : 'text';
      if (kind === 'image' && st.size > 15 * 1048576) throw new Error(`${path.basename(p)} is larger than 15 MB.`);
      this.state(id).grantedFiles.add(fold(p));
      return { name: path.basename(p), path: p, kind, size: st.size };
    });
  }

  readonly api = {
    getSettings: async () => this.settings.get(),
    /** Names of settings that were damaged and went back to their standard value at this start. */
    repairedSettings: async () => this.settings.repaired,
    /** What the user keeps inside the program folder, from versions that allowed it. */
    inProgramFolder: async (): Promise<string[]> => { const s = this.settings.get(); return [...new Set([s.modelsDir, s.workspaceRoot, ...s.extraFolders, ...this.db.projects().map((p) => p.path)])].filter((d) => d && this.inProgram(d)); },
    updateSettings: async (patch: Partial<Settings>) => {
      if (patch.modelsDir) this.notInProgram(patch.modelsDir);
      if (patch.extraFolders) patch.extraFolders = patch.extraFolders.map((f) => this.checkFolder(f));
      if (patch.workspaceRoot) { this.notInProgram(patch.workspaceRoot); fs.mkdirSync(patch.workspaceRoot, { recursive: true }); patch.workspaceRoot = this.checkFolder(patch.workspaceRoot); }
      const before = this.settings.get(); const s = this.settings.update(patch);
      if (before.modelsDir !== s.modelsDir || before.ollamaExe !== s.ollamaExe || before.ollamaUrl !== s.ollamaUrl || before.integratedGpu !== s.integratedGpu || before.spreadGpus !== s.spreadGpus) void this.runtime.restart();
      return s;
    },

    appearance: async (): Promise<Appearance> => this.appearance.get(),
    saveAppearance: async (a: Appearance): Promise<void> => { this.appearance.save({ ...a, assets: this.appearance.get().assets }); },
    addAsset: async (file: string, kind: Asset['kind']): Promise<Asset> => this.appearance.addAsset(String(file), kind === 'font' ? 'font' : 'image'),
    removeAsset: async (id: string): Promise<void> => { this.appearance.removeAsset(id); },
    assetData: async (id: string): Promise<string> => this.appearance.assetData(id),

    listConversations: async (search?: string, archived = false) => this.db.conversations(search, archived === true),
    findMessages: async (text: string): Promise<FoundMessage[]> => this.db.findMessages(String(text ?? '')),
    /** Continues in a new conversation from any message. With a text, that text replaces the chosen message of the user and is sent. */
    branchConversation: async (id: string, messageId: string, text?: string): Promise<Conversation> => {
      const m = this.db.message(messageId); if (!m || m.conversationId !== id) throw new Error('This message no longer exists.'); if (text !== undefined && (m.role !== 'user' || !text.trim())) throw new Error('Write a message first.');
      const all = this.db.messages(id); let end = m.seq; if (m.toolCalls.length) for (const x of all) if (x.seq > m.seq) { if (x.role !== 'tool') break; end = x.seq; }
      const old = this.db.conversation(id); const base = old.title.replace(/ \(\d+\)$/, ''); const titles = new Set(this.db.everyConversation().map((c) => c.title)); let n = 2; while (titles.has(`${base} (${n})`)) n++;
      const c = this.db.branchConversation(id, end, `${base} (${n})`); this.state(id).grantedFiles.forEach((f) => this.state(c.id).grantedFiles.add(f));
      if (text !== undefined) { const mine = this.db.messages(c.id).at(-1)!; this.db.updateMessage(mine.id, { content: text.trim() }); this.startRun(c.id); }
      this.emit({ type: 'conversations' }); return this.db.conversation(c.id);
    },
    exportConversation: async (id: string, format: 'md' | 'json'): Promise<{ name: string; text: string }> => { const c = this.db.conversation(id); return format === 'md' ? { name: `${c.title}.md`, text: exportMarkdown(this.db, id) } : { name: `${c.title}.json`, text: JSON.stringify(exportJson(this.db, [id]), null, 1) }; },
    exportAll: async (): Promise<string> => JSON.stringify(exportJson(this.db, this.db.everyConversation().map((c) => c.id))),
    importConversations: async (text: string): Promise<number> => { const n = importConversations(this.db, String(text), this.defaultWorkspace(null)); this.emit({ type: 'conversations' }); return n; },
    storage: async (): Promise<StoragePart[]> => { const s = this.settings.get(); return storageParts(this.o.dataDir, { modelsDir: s.modelsDir, browsersDir: s.browsersDir, runtimeDir: path.dirname(s.ollamaExe) }); },
    /** Removes only things Hearth can do without. Conversations, models and files of the user are never part of this. */
    clearStorage: async (id: string) => {
      if (this.runs.size) throw new Error('Wait until the assistant is finished.');
      if (id === 'index') this.services.index.clear();
      else if (id === 'backups') { fs.rmSync(path.join(this.o.dataDir, 'backups'), { recursive: true, force: true }); this.db.forgetBackups(); }
      else if (id === 'logs') for (const f of fs.readdirSync(path.join(this.o.dataDir, 'logs'))) try { fs.truncateSync(path.join(this.o.dataDir, 'logs', f)); } catch { /* still in use */ }
      else throw new Error('This cannot be cleared.');
    },
    clearActivityLog: async () => this.db.clearLogs(),
    deleteArchived: async (): Promise<number> => { const l = this.db.conversations('', true); for (const c of l) await this.api.deleteConversation(c.id); return l.length; },
    openConversation: async (id: string): Promise<ConversationView> => {
      const c = this.db.conversation(id); const s = this.settings.get(); const state = this.state(id);
      const schemas = JSON.stringify(this.tools(c).map((t) => ({ name: t.name, description: t.description, parameters: t.parameters })));
      const { usage } = this.context.build(c, systemPrompt(c, s, this.db.project(c.projectId), '', true, this.paints()), schemas, { numCtx: s.numCtx, budget: Math.floor(s.numCtx * s.contextBudget) - Math.min(2048, Math.floor(s.numCtx * 0.1)) }, c.model ?? s.model);
      return { conversation: c, messages: this.db.messages(id).filter((m) => !m.meta.hidden), changes: this.db.changes(id).map(publicChange), processes: this.services.processes.list(id), usage, hosts: [...state.hosts], live: this.live.get(id) ?? null, ...this.services.broker.pending(id) };
    },
    createConversation: async (p: { projectId?: string | null; workspace?: string; mode?: PermissionMode } = {}) => {
      const c = this.db.createConversation({ projectId: p.projectId ?? null, workspace: p.workspace ? this.checkFolder(p.workspace) : this.defaultWorkspace(p.projectId ?? null), mode: p.mode ?? this.db.project(p.projectId ?? null)?.settings.mode ?? this.settings.get().mode });
      const own = this.db.project(c.projectId)?.settings.model; if (own) { c.model = own; this.db.updateConversation(c.id, { model: own }); }
      this.emit({ type: 'conversations' }); return c;
    },
    updateConversation: async (id: string, p: Partial<Pick<Conversation, 'title' | 'favorite' | 'mode' | 'model' | 'projectId' | 'workspace' | 'archived'>>) => {
      const patch: Partial<Conversation> = {};
      if (typeof p.title === 'string' && p.title.trim()) patch.title = p.title.trim().slice(0, 120);
      if (typeof p.favorite === 'boolean') patch.favorite = p.favorite;
      if (p.mode && ['ask', 'auto', 'full', 'readonly'].includes(p.mode)) { patch.mode = p.mode; this.services.broker.clearRules(id); }
      if (typeof p.archived === 'boolean') { if (p.archived) this.notRunning(id); patch.archived = p.archived; }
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
      const context = [memory, await this.projectHints(c, text), attachmentText(attachments)].filter(Boolean).join('\n\n');
      const m = this.db.addMessage({ conversationId: id, role: 'user', content: text.trim(), attachments, meta: context ? { context } : {} });
      if (first && c.title === 'New conversation') { const t = (text.trim() || attachments[0].name).split('\n')[0]; this.db.updateConversation(id, { title: t.length > 60 ? `${t.slice(0, 60).replace(/\s+\S*$/, '')}...` : t }); }
      this.emit({ type: 'message', message: m }); this.db.updateConversation(id, {}, true); this.emit({ type: 'conversations' });
      this.startRun(id);
    },
    stop: async (id: string) => this.stopRun(id),
    /** Takes effect before the next step. What is already running is finished first. */
    pause: async (id: string) => { if (!this.runs.has(id)) throw new Error('Nothing is running here.'); if (!this.pauses.has(id)) { let go = () => undefined as void; const wait = new Promise<void>((r) => { go = r; }); this.pauses.set(id, { go, wait }); } },
    resume: async (id: string) => {
      const p = this.pauses.get(id); if (p) { this.pauses.delete(id); p.go(); return; }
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
      await this.ready(model);
      const work = this.context.prepare(id, systemPrompt(c, s, this.db.project(c.projectId), this.python(), true, this.paints()), '[]', { numCtx: s.numCtx, budget: Math.floor(s.numCtx * s.contextBudget) }, model,
        async (p) => (await this.models.chat({ model, messages: [{ role: 'user', content: p }], think: false, numCtx: s.numCtx, maxOutput: 1800, temperature: 0.2, topP: 0.9, keepAliveMin: s.keepAliveMin }, abort.signal, () => undefined)).content,
        (text) => this.emit({ type: 'activity', conversationId: id, text }), true);
      const done = work.then(() => undefined, () => undefined).then(() => { this.runs.delete(id); this.emit({ type: 'activity', conversationId: id, text: '' }); this.setStatus(id, 'idle'); });
      this.runs.set(id, { abort, done }); this.setStatus(id, 'running');
      const r = await work; await done; const gone = new Set(r.forgotten); for (const v of this.state(id).seen.values()) if (gone.has(v.callId)) v.range = 'gone';
      return (await this.api.openConversation(id)).usage;
    },
    answerPermission: async (id: string, a: PermissionAnswer) => this.services.broker.answerPermission(id, a),
    answerQuestions: async (id: string, answers: string[]) => this.services.broker.answerQuestions(id, answers),
    revertChange: async (id: string) => { const c = await this.services.history.revert(id); this.state(c.conversationId).seen.delete(fold(c.path)); return c; },
    /** A picture of a message for the chat. Only files that belong to a message can be shown. */
    messagePicture: async (conversationId: string, messageId: string, index: number) => {
      const a = this.db.messages(conversationId).find((m) => m.id === messageId)?.attachments[index]; if (a?.kind !== 'image' || !fs.existsSync(a.path) || fs.statSync(a.path).size > 40 * 1048576) return null;
      const b = (this.o.host?.shrink ?? ((x: Buffer) => x))(fs.readFileSync(a.path)); const type = b.subarray(0, 4).toString('hex') === '89504e47' ? 'png' : b.subarray(0, 3).toString('hex') === 'ffd8ff' ? 'jpeg' : b.subarray(8, 12).toString('latin1') === 'WEBP' ? 'webp' : b.subarray(0, 4).toString('latin1') === 'GIF8' ? 'gif' : null;
      return type && `data:image/${type};base64,${b.toString('base64')}`;
    },
    testMedia: async (which: 'image' | 'speech') => testMedia(this.settings.get(), which === 'image' ? 'image' : 'speech'),
    picturesStatus: async () => this.pictures.get(),
    installPictures: async () => this.pictures.install(),
    cancelPictures: async () => { this.pictures.cancel(); this.trying?.abort(); },
    removePictures: async () => this.pictures.remove(),
    /** Makes one picture for the settings and returns it. It is not stored. */
    tryPictures: async () => {
      if (this.bench) throw new Error('A benchmark is running. Wait until it is finished.'); if (this.runs.size) throw new Error('Wait until the assistant is finished.'); if (this.trying) throw new Error('A picture is already being made.');
      const abort = new AbortController(); this.trying = abort;
      try { return `data:image/png;base64,${(await this.pictures.make({ prompt: 'A red fox sitting in a snowy pine forest at sunrise, soft golden light, detailed photo', width: 768, height: 512 }, abort.signal)).toString('base64')}`; }
      catch (e) { if (abort.signal.aborted) return null; throw e; } finally { this.trying = null; }
    },
    /** A recording from the microphone, as WAV. It is not stored. */
    transcribe: async (wav: string) => { if (typeof wav !== 'string' || wav.length > 100 * 1048576) throw new Error('This recording is too long.'); const s = this.settings.get(); return s.speechUrl ? transcribe(s, Buffer.from(wav, 'base64'), 'recording.wav') : this.listener.transcribe(Buffer.from(wav, 'base64'), 'recording.wav'); },
    speechStatus: async () => this.listener.get(),
    installSpeech: async () => this.listener.install(),
    cancelSpeech: async () => this.listener.cancel(),
    removeSpeech: async () => this.listener.remove(),
    changeDiff: async (id: string) => this.services.history.diff(id),
    stopProcess: async (id: string) => this.services.processes.stop(id),

    listProjects: async () => this.db.projects(),
    saveProject: async (p: Partial<Project> & { name: string; path: string }) => {
      if (!p.name.trim()) throw new Error('Give the project a name.'); const old = p.id ? this.db.project(p.id) : null; const dir = this.checkFolder(p.path); const x = p.settings;
      const settings = x && { mode: x.mode && ['ask', 'auto', 'full', 'readonly'].includes(x.mode) ? x.mode : null, model: typeof x.model === 'string' && x.model ? x.model : null, toolRules: cleanRules(x.toolRules) };
      if (old && old.path !== dir) this.services.index.remove(old.id); return this.db.saveProject({ ...p, name: p.name.trim(), path: dir, settings });
    },
    projectPage: async (id: string): Promise<ProjectPage> => {
      const project = this.db.project(id); if (!project) throw new Error('This project no longer exists.');
      const tasks = this.db.projectConversations(id).map((c) => ({ id: c.id, title: c.title, status: c.status, done: c.plan.filter((s) => s.status === 'done' || s.status === 'skipped').length, steps: c.plan.length, files: new Set(this.db.changes(c.id).filter((x) => !x.reverted).map((x) => x.path)).size, tokens: c.outputTokens, updatedAt: c.updatedAt, archived: c.archived }));
      const docs = [project.path, path.join(project.path, 'docs')].flatMap((d) => { try { return fs.readdirSync(d, { withFileTypes: true }).filter((f) => f.isFile() && /\.(md|markdown|txt|pdf)$/i.test(f.name)).map((f) => path.join(d, f.name)); } catch { return []; } }).slice(0, 40);
      return { project, tasks, memories: this.db.memories(id).filter((m) => m.projectId === id), docs, index: this.services.index.state(id) };
    },
    updateProjectIndex: async (id: string) => { const p = this.db.project(id); if (!p) throw new Error('This project no longer exists.'); return this.services.index.update(id, realPath(p.path), 60000); },
    deleteProject: async (id: string) => { this.services.index.remove(id); this.db.deleteProject(id); this.emit({ type: 'conversations' }); },

    listMemories: async () => this.db.memories(),
    saveMemory: async (m: Pick<Memory, 'category' | 'projectId' | 'content'> & { id?: string }) => { if (!m.content.trim()) throw new Error('The memory is empty.'); return m.id ? this.db.saveMemory({ ...m, content: m.content.trim() }) : this.services.memory.save(m.category, m.content, m.projectId).memory; },
    deleteMemory: async (id: string) => this.db.deleteMemory(id),

    runtimeStatus: async () => this.runtime.get(),
    startRuntime: async () => this.runtime.start(),
    restartRuntime: async () => this.runtime.restart(),
    installRuntime: async () => {
      this.installing = new AbortController(); const target = path.join(this.o.dataDir, 'runtime', 'ollama');
      await this.runtime.install(target, this.installing.signal, (await this.hardware.report()).gpus.some((g) => g.vendor === 'AMD' && g.kind !== 'integrated')); this.settings.update({ ollamaExe: ollamaIn(target) }); return this.runtime.start();
    },
    cancelInstall: async () => this.installing?.abort(),
    updateStatus: async () => this.updates.get(),
    checkUpdate: async () => this.updates.check(),
    downloadUpdate: async () => this.updates.download(),
    cancelUpdate: async () => this.updates.cancel(),
    hardware: async (): Promise<HardwareStatus> => this.hardware.live(this.runtime.get().state === 'running' ? await this.client.loaded().catch(() => []) : []),
    hardwareReport: async (fresh = false): Promise<HardwareReport> => this.hardware.report(fresh === true),
    recommendations: async (contextLength?: number): Promise<Recommendations> => {
      const hw = await this.hardware.report(); const installed = await this.models.list().catch(() => []);
      const others = await Promise.all(installed.filter((m) => !this.models.isServer(m.name) && !CATALOG.some((c) => c.name === m.name)).map(async (m) => { try { return describeInstalled(m, await this.client.show(m.name)); } catch { return null; } }));
      return recommend({ catalog: CATALOG, catalogDate: CATALOG_DATE, hardware: hw, installed, extra: others.filter((m) => m !== null), benchmarks: this.db.benchmarks(), contextLength: Number(contextLength) >= 2048 ? Number(contextLength) : this.settings.get().numCtx });
    },
    /** Makes a model the default and adapts the context when the chosen one does not fit, so it works without further settings. */
    useModel: async (name: string) => {
      const r = (await this.api.recommendations()).models.find((m) => m.model.name === name); const patch: Partial<Settings> = { model: name }; const now = this.settings.get().numCtx;
      if (r && r.estimate.placement !== 'none' && r.estimate.contextLength < now) patch.numCtx = Math.max(8192, r.estimate.contextLength);
      return { settings: await this.api.updateSettings(patch), contextChanged: patch.numCtx ?? null };
    },
    listModels: async () => this.models.list(),
    modelDetails: async (name: string) => this.models.show(name),

    benchmarks: async (): Promise<BenchmarkResult[]> => this.db.benchmarks(),
    deleteBenchmark: async (id: string) => this.db.deleteBenchmark(id),
    benchmarkSeconds: async (model: string, parts: BenchPart[], thinking: boolean) => { const e = (await this.api.recommendations()).models.find((m) => m.model.name === model)?.estimate.speed; return benchSeconds(e ? (e.low + e.high) / 2 : 15, parts, thinking); },
    startBenchmark: async (model: string, parts: BenchPart[], thinking = true) => {
      if (this.bench) throw new Error('A benchmark is already running.');
      if (this.runs.size) throw new Error('The assistant is working. Wait until it is finished, because both would slow each other down.');
      if (!parts.length) throw new Error('Choose at least one part.');
      const abort = new AbortController(); const b = { model, abort, done: Promise.resolve() }; this.bench = b;
      const tell = (progress: { part: BenchPart; text: string; done: number; total: number } | null, result: BenchmarkResult | null, error = '') => this.emit({ type: 'benchmark', progress: progress && { model, ...progress }, result, error });
      const work = async () => {
        let result: BenchmarkResult | null = null; let error = '';
        try {
          await this.ready(model); if (this.models.isServer(model)) throw new Error('Benchmarks work only with models that run in Ollama.');
          result = await runBenchmark({ model, numCtx: this.settings.get().numCtx, parts, thinking }, {
            client: this.client, hardware: async () => hardwareKey(await this.hardware.report()), progress: (p) => tell(p, null),
            sample: async () => { const g = await this.hardware.gpus(); return { gpu: g.length ? Math.max(...g.map((x) => x.utilization ?? 0)) : null, vram: g.length ? g.reduce((n, x) => n + (x.vramUsed ?? 0), 0) : null }; },
          }, abort.signal);
          this.db.saveBenchmark(result);
        } catch (e) { error = abort.signal.aborted ? 'Cancelled' : (e as Error).message; }
        this.bench = null; tell(null, result, error);
      };
      b.done = work();
    },
    cancelBenchmark: async () => { this.bench?.abort.abort(); await this.bench?.done; },
    pullModel: async (name: string) => {
      if (typeof name !== 'string') throw new Error('This is not a valid model name.');
      name = name.trim(); if (!/^[\w.-]+(\/[\w.-]+)*(:[\w.-]+)?$/.test(name)) throw new Error('This is not a valid model name.');
      if (/cloud$/i.test(name)) throw new Error('Cloud models run on other computers and are not allowed here.');
      if (this.pulls.has(name)) throw new Error('This model is already being downloaded.');
      if ((await this.runtime.start()).state !== 'running') throw new Error('The local AI runtime is not running.');
      const dir = this.settings.get().modelsDir;
      const tooFull = (need: number) => { const f = this.hardware.freeSpace(dir); return f >= 0 && need + 1e9 > f ? `There is not enough space. The download needs ${(need / 1e9).toFixed(1)} GB, but the drive with the models has only ${(f / 1e9).toFixed(1)} GB free.` : ''; };
      // An earlier, unfinished download already holds part of the files. Then the exact rest is checked once it is known.
      let partial = false; try { partial = fs.readdirSync(path.join(dir, 'blobs')).some((f) => f.includes('-partial')); } catch { /* nothing was downloaded yet */ }
      const full = partial || (await this.client.list()).some((m) => m.name === name) ? '' : tooFull(CATALOG.find((c) => c.name === name)?.size ?? 0); if (full) throw new Error(full);
      const abort = new AbortController(); this.pulls.set(name, abort); let last = 0; let reason = '';
      void this.client.pull(name, (status, completed, total) => { if (total && !reason && (reason = tooFull(total - completed))) return abort.abort(); if (Date.now() - last > 250) { last = Date.now(); this.emit({ type: 'pull', model: name, status, completed, total, done: false, error: '' }); } }, abort.signal)
        .then(() => this.emit({ type: 'pull', model: name, status: 'success', completed: 1, total: 1, done: true, error: '' }), (e) => this.emit({ type: 'pull', model: name, status: '', completed: 0, total: 0, done: true, error: reason || (abort.signal.aborted ? 'Cancelled' : (e as Error).message) }))
        .finally(() => this.pulls.delete(name));
    },
    cancelPull: async (name: string) => this.pulls.get(name.trim())?.abort(),
    deleteModel: async (name: string) => { if (this.runs.size || this.bench) throw new Error('Wait until the assistant is finished.'); await this.client.remove(name); },
    /** Loads the chosen model in advance, so the first answer does not have to wait for it. */
    preload: async () => { const s = this.settings.get(); if (this.models.isServer(s.model) || (await this.runtime.start()).state !== 'running' || !(await this.client.list()).some((m) => m.name === s.model)) return; await this.client.load(s.model, s.numCtx, s.keepAliveMin); },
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
    listSchedules: async () => this.db.schedules(),
    deleteSchedule: async (id: string) => { this.db.deleteSchedule(id); this.emit({ type: 'schedules' }); },
    listTools: async () => this.allTools().concat(BUILT_IN.filter((t) => t.name === 'search_project')).map((t) => ({ name: t.name, description: t.description, readOnly: !!t.readOnly })),
    listLogs: async () => this.db.logs(),

    remoteStatus: async () => this.remote.status(),
    updateRemote: async (p: { enabled?: boolean; lan?: boolean; funnel?: boolean; port?: number }) => { await this.remote.update(p ?? {}); return this.remote.status(); },
    setRemotePassword: async (password: string) => { await this.remote.setPassword(String(password ?? '')); return this.remote.status(); },
    revokeDevice: async (id: string) => { this.remote.revoke(String(id)); return this.remote.status(); },
    remoteDiagnose: async () => this.remote.diagnose(),
    /** The dashboard. Only numbers and model names: no names of the PC, its user or folders. */
    serverStatus: async (): Promise<ServerStatus> => {
      const hw = await this.api.hardware(); const s = this.settings.get(); const all = this.db.conversations().filter(isBusy);
      const storage = [{ what: 'Models', dir: s.modelsDir }, { what: 'Conversations and settings', dir: this.o.dataDir }].map((x) => ({ what: x.what, ...(this.hardware.space(x.dir) ?? { total: 0, free: 0 }) }));
      return {
        version: this.o.app?.version ?? '0.0.0', uptimeSec: Math.round(process.uptime()), cpuPercent: cpuPercent(), ramTotal: hw.ramTotal, ramUsed: hw.ramTotal - hw.ramFree,
        gpus: hw.gpus.map((g) => ({ name: g.name, utilization: g.utilization, vramTotal: g.vramTotal, vramUsed: g.vramUsed })), storage: storage[0].total === storage[1].total && storage[0].free === storage[1].free ? [{ ...storage[0], what: 'Models, conversations and settings' }] : storage,
        runtime: this.runtime.get().state, model: s.model, loaded: hw.loaded, installed: (await this.models.list().catch(() => [])).length,
        working: all.filter((c) => c.status === 'running').length, waiting: all.filter((c) => c.status !== 'running').length, devices: this.remote.connections,
      };
    },
  };
}
export type Api = Engine['api'];

let lastCpu = os.cpus().map((c) => c.times);
/** How busy the processor was since the last call, in percent. */
function cpuPercent(): number | null {
  const now = os.cpus().map((c) => c.times); let idle = 0; let total = 0;
  now.forEach((t, i) => { const p = lastCpu[i]; if (!p) return; const sum = (x: typeof t) => x.user + x.nice + x.sys + x.idle + x.irq; idle += t.idle - p.idle; total += sum(t) - sum(p); });
  lastCpu = now; return total > 0 ? Math.round(100 * (1 - idle / total)) : null;
}
