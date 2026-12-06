import { create } from 'zustand';
import type { BenchmarkResult, ModelReport, Recommendations } from '@shared/platform';
import type { AppEvent, BenchProgress, ContextUsage, Conversation, FileChange, FoundMessage, Message, ModelInfo, PermissionRequest, PicturesStatus, SpeechStatus, ProcessInfo, Project, QuestionRequest, RuntimeStatus, Settings, UpdateStatus } from '@shared/types';
import { api, web } from './api';
import { bootLook, pauseCss } from './look';
import type { ModelsTab } from './Models';

export interface Progress { status: string; completed: number; total: number; done: boolean; error: string }
export interface Toast { id: number; text: string; kind: 'error' | 'info' }
interface Live { id: string; content: string; thinking: string }
interface State {
  ready: boolean; settings: Settings | null; runtime: RuntimeStatus | null; models: ModelInfo[]; conversations: Conversation[]; projects: Project[]; search: string;
  current: Conversation | null; messages: Message[]; live: Live | null; activity: string; running: Record<string, string>; output: Record<string, string>;
  changes: FileChange[]; processes: ProcessInfo[]; usage: ContextUsage | null; permissions: PermissionRequest[]; questions: QuestionRequest[]; hosts: string[]; problem: string;
  pulls: Record<string, Progress>; install: Progress | null; update: UpdateStatus | null; pictures: PicturesStatus | null; speech: SpeechStatus | null; toasts: Toast[]; settingsTab: string | null; drafts: Record<string, string>;
  view: 'chat' | 'models' | 'project'; modelsTab: ModelsTab; projectId: string | null; palette: boolean; find: string | null; jump: string | null; found: FoundMessage[]; archive: boolean; pausing: boolean;
  /** Side panels opened for a moment in a window that is too narrow to keep them open. */
  peek: { sidebar: boolean; panel: boolean };
  bench: BenchProgress | null; benchDone: number; advice: Recommendations | null;
}
export const useStore = create<State>(() => ({
  ready: false, settings: null, runtime: null, models: [], conversations: [], projects: [], search: '', current: null, messages: [], live: null, activity: '', running: {}, output: {},
  changes: [], processes: [], usage: null, permissions: [], questions: [], hosts: [], problem: '', pulls: {}, install: null, update: null, pictures: null, speech: null, toasts: [], settingsTab: null, drafts: {},
  view: 'chat', modelsTab: 'you', projectId: null, palette: false, find: null, jump: null, found: [], archive: false, pausing: false, peek: { sidebar: false, panel: false }, bench: null, benchDone: 0, advice: null,
}));
const set = useStore.setState; const get = useStore.getState;

let toastId = 0;
export function toast(text: string, kind: Toast['kind'] = 'info') { const id = ++toastId; set((s) => ({ toasts: [...s.toasts.slice(-3), { id, text, kind }] })); setTimeout(() => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), kind === 'error' ? 9000 : 4000); }
/** Runs an action and shows its error instead of failing silently. */
export async function attempt<T>(fn: () => Promise<T>): Promise<T | undefined> { try { return await fn(); } catch (e) { toast((e as Error).message, 'error'); return undefined; } }

let listCall = 0;
/** Answers can arrive in another order than the questions were asked, so only the newest one counts. */
export const refreshList = async () => { const call = ++listCall; const { search, archive } = get(); const [conversations, projects, found] = await Promise.all([api.listConversations(search, archive), api.listProjects(), search.trim().length > 1 ? api.findMessages(search) : []]); if (call === listCall) set({ conversations, projects, found }); };
/** Labels, abilities and ratings of the models. Reading the hardware takes a moment, so nothing waits for it. */
export const refreshAdvice = async () => { const advice = await api.recommendations().catch(() => null); if (advice) set({ advice }); };
export const refreshModels = async () => { set({ models: await api.listModels().catch(() => []) }); void refreshAdvice(); };
export const reportOf = (s: State, name: string): ModelReport | undefined => s.advice?.models.find((m) => m.model.name === name);
export const modelLabel = (s: State, name: string) => reportOf(s, name)?.model.label ?? name.replace(/^server:/, '');
export const showModels = (modelsTab: ModelsTab = 'you') => set({ view: 'models', modelsTab, settingsTab: null });
export const showProject = (projectId: string) => set({ view: 'project', projectId });
export const saveSettings = async (p: Partial<Settings>) => { const settings = await attempt(() => api.updateSettings(p)); if (settings) set({ settings }); };

export async function open(id: string | null, jump: string | null = null) {
  set({ view: 'chat', find: null, jump, pausing: false, peek: { sidebar: false, panel: false } });
  if (!id) { set({ current: null, messages: [], live: null, activity: '', running: {}, output: {}, changes: [], processes: [], usage: null, permissions: [], questions: [], hosts: [], problem: '' }); pauseCss(false); return; }
  const v = await attempt(() => api.openConversation(id)); if (!v) return;
  set({ current: v.conversation, messages: v.messages, live: v.live, activity: v.conversation.status === 'running' ? 'Working' : '', running: {}, output: {}, changes: v.changes, processes: v.processes, usage: v.usage, permissions: v.permissions, questions: v.questions, hosts: v.hosts, problem: '' });
  pauseCss(v.permissions.length > 0);
}
export async function newChat(projectId: string | null = null) { const c = await attempt(() => api.createConversation({ projectId })); if (c) { await open(c.id); await refreshList(); } return c; }
export async function reloadCurrent() { const c = get().current; if (c) { const v = await api.openConversation(c.id); set({ messages: v.messages, usage: v.usage, changes: v.changes }); } }
/** After a phone lost its connection: loads again what may have changed meanwhile, and keeps the place where the user is. */
async function resync() {
  const [settings, runtime, pictures, speech] = await Promise.all([api.getSettings(), api.runtimeStatus(), api.picturesStatus(), api.speechStatus()]);
  set({ settings, runtime, pictures, speech }); await Promise.all([refreshList(), refreshModels()]);
  const c = get().current; if (!c) return;
  const v = await api.openConversation(c.id).catch(() => null); if (!v) { if (get().current?.id === c.id) await open(null); return; }
  if (get().current?.id !== c.id) return;
  set({ current: v.conversation, messages: v.messages, live: v.live, activity: v.conversation.status === 'running' ? get().activity || 'Working' : '', running: v.conversation.status === 'running' ? get().running : {}, changes: v.changes, processes: v.processes, usage: v.usage, permissions: v.permissions, questions: v.questions, hosts: v.hosts });
  pauseCss(v.permissions.length > 0);
}

function onEvent(e: AppEvent) {
  const mine = 'conversationId' in e && e.conversationId === get().current?.id;
  switch (e.type) {
    case 'message': if (e.message.conversationId === get().current?.id && !e.message.meta.hidden) set((s) => ({ messages: [...s.messages.filter((m) => m.id !== e.message.id), e.message], live: s.live?.id === e.message.id ? null : s.live })); break;
    case 'delta': if (mine) set((s) => ({ live: s.live?.id === e.messageId ? { ...s.live, content: s.live.content + e.content, thinking: s.live.thinking + e.thinking } : { id: e.messageId, content: e.content, thinking: e.thinking } })); break;
    case 'conversation': {
      const c = e.conversation; const here = get().current?.id === c.id; const stopped = c.status === 'idle' || c.status === 'interrupted'; if (here && c.status !== 'running') set({ pausing: false });
      set((s) => ({ conversations: s.conversations.map((x) => (x.id === c.id ? c : x)), ...(here ? { current: c, ...(stopped ? { live: null, activity: '', running: {} } : {}) } : {}) })); break;
    }
    case 'conversations': void refreshList(); break;
    case 'activity': if (mine) set({ activity: e.text }); break;
    case 'tool-start': if (mine) set((s) => ({ running: { ...s.running, [e.callId]: e.title } })); break;
    case 'tool-output': if (mine) set((s) => ({ output: { ...s.output, [e.callId]: ((s.output[e.callId] ?? '') + e.chunk).slice(-12000) } })); break;
    case 'tool-end': if (mine) set((s) => { const running = { ...s.running }; delete running[e.callId]; return { running }; }); break;
    case 'permission': if (e.request.conversationId === get().current?.id) { set((s) => ({ permissions: [...s.permissions, e.request] })); pauseCss(true); } break;
    case 'question': if (e.request.conversationId === get().current?.id) set((s) => ({ questions: [...s.questions, e.request] })); break;
    case 'request-closed': set((s) => ({ permissions: s.permissions.filter((p) => p.id !== e.id), questions: s.questions.filter((q) => q.id !== e.id) })); pauseCss(get().permissions.length > 0); break;
    case 'context': if (mine) set({ usage: e.usage }); break;
    case 'file-change': if (e.change.conversationId === get().current?.id) set((s) => ({ changes: [...s.changes.filter((c) => c.id !== e.change.id), e.change].sort((a, b) => a.createdAt - b.createdAt) })); break;
    case 'process': if (e.process.conversationId === get().current?.id) set((s) => ({ processes: [...s.processes.filter((p) => p.id !== e.process.id), e.process] })); break;
    case 'network': if (mine) set((s) => ({ hosts: [...new Set([...s.hosts, e.host])] })); break;
    case 'runtime': set({ runtime: e.status }); if (e.status.state === 'running') void refreshModels(); break;
    case 'pull': set((s) => ({ pulls: { ...s.pulls, [e.model]: e } })); if (e.done) { void refreshModels(); if (!e.error) { toast(`${e.model} is ready.`); setTimeout(() => set((s) => { const pulls = { ...s.pulls }; delete pulls[e.model]; return { pulls }; }), 1500); } } break;
    case 'install': set({ install: e }); break;
    case 'update': set({ update: e.status }); break;
    case 'speech': if (get().speech?.state === 'installing' && e.status.state === 'ready') toast('Speech recognition is ready. Use the microphone below the message field.'); set({ speech: e.status }); break;
    case 'pictures': if (get().pictures?.state === 'installing' && e.status.state === 'ready') toast('The picture generator is ready. Ask for a picture in any chat.'); set({ pictures: e.status }); break;
    case 'benchmark': onBenchmark(e.progress, e.result, e.error); break;
    case 'error': if (mine) set({ problem: e.message }); else toast(e.message, 'error'); break;
    case 'reminder': toast(`Reminder: ${e.text}`); break;
    case 'schedules': window.dispatchEvent(new Event('schedules')); break;
    case 'remote': window.dispatchEvent(new Event('remote')); break;
    case 'mcp': window.dispatchEvent(new CustomEvent('mcp', { detail: e.servers })); break;
  }
}
function onBenchmark(progress: BenchProgress | null, result: BenchmarkResult | null, error: string) {
  set({ bench: progress }); if (progress) return; set((s) => ({ benchDone: s.benchDone + 1 })); void refreshAdvice();
  if (result) toast(`The benchmark is finished.${result.complete ? '' : ' Some parts could not be measured.'}`); else if (error && error !== 'Cancelled') toast(error, 'error');
}
let started = false;
export async function boot() {
  if (started) return; started = true;
  window.hearth.onEvent(onEvent);
  // A phone keeps the open conversation and unsent texts when the page is loaded again.
  const saved = web ? { current: localStorage.getItem('hearth.current') ?? '', drafts: (() => { try { return JSON.parse(sessionStorage.getItem('hearth.drafts') ?? '{}') as Record<string, string>; } catch { return {}; } })() } : null;
  if (web) {
    web.onReconnect(() => void resync().catch(() => undefined)); set({ drafts: saved!.drafts });
    useStore.subscribe((s, old) => { if (s.current?.id !== old.current?.id) localStorage.setItem('hearth.current', s.current?.id ?? ''); if (s.drafts !== old.drafts) sessionStorage.setItem('hearth.drafts', JSON.stringify(s.drafts)); });
  }
  const [settings, runtime, update, pictures, speech] = await Promise.all([api.getSettings(), api.runtimeStatus(), api.updateStatus(), api.picturesStatus(), api.speechStatus(), bootLook()]);
  set({ settings, runtime, update, pictures, speech }); await Promise.all([refreshList(), refreshModels()]);
  void api.inProgramFolder().then((l) => { if (l.length) toast(`Better not keep your own files in the program folder: ${l.join(', ')}. Move them to another folder and choose that one in Hearth.`, 'error'); }).catch(() => undefined);
  void api.repairedSettings().then((l) => { if (l.length) toast(`Some settings were damaged by another program and are back to standard: ${l.join(', ')}. Your conversations are unchanged.`, 'error'); }).catch(() => undefined);
  if (saved?.current && get().conversations.some((c) => c.id === saved.current)) await open(saved.current);
  else if (settings.startWith === 'last' && get().conversations[0]) await open(get().conversations[0].id);
  set({ ready: true });
}
