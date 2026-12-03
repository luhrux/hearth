import { create } from 'zustand';
import type { AppEvent, ContextUsage, Conversation, FileChange, Message, ModelInfo, PermissionRequest, ProcessInfo, Project, QuestionRequest, RuntimeStatus, Settings } from '@shared/types';
import { api } from './api';

export interface Progress { status: string; completed: number; total: number; done: boolean; error: string }
export interface Toast { id: number; text: string; kind: 'error' | 'info' }
interface Live { id: string; content: string; thinking: string }
interface State {
  ready: boolean; settings: Settings | null; runtime: RuntimeStatus | null; models: ModelInfo[]; conversations: Conversation[]; projects: Project[]; search: string;
  current: Conversation | null; messages: Message[]; live: Live | null; activity: string; running: Record<string, string>; output: Record<string, string>;
  changes: FileChange[]; processes: ProcessInfo[]; usage: ContextUsage | null; permissions: PermissionRequest[]; questions: QuestionRequest[]; hosts: string[]; problem: string;
  pulls: Record<string, Progress>; install: Progress | null; toasts: Toast[]; settingsTab: string | null; panel: boolean; sidebar: boolean; drafts: Record<string, string>;
}
export const useStore = create<State>(() => ({
  ready: false, settings: null, runtime: null, models: [], conversations: [], projects: [], search: '', current: null, messages: [], live: null, activity: '', running: {}, output: {},
  changes: [], processes: [], usage: null, permissions: [], questions: [], hosts: [], problem: '', pulls: {}, install: null, toasts: [], settingsTab: null, panel: window.innerWidth > 1180, sidebar: true, drafts: {},
}));
const set = useStore.setState; const get = useStore.getState;

let toastId = 0;
export function toast(text: string, kind: Toast['kind'] = 'info') { const id = ++toastId; set((s) => ({ toasts: [...s.toasts.slice(-3), { id, text, kind }] })); setTimeout(() => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), kind === 'error' ? 9000 : 4000); }
/** Runs an action and shows its error instead of failing silently. */
export async function attempt<T>(fn: () => Promise<T>): Promise<T | undefined> { try { return await fn(); } catch (e) { toast((e as Error).message, 'error'); return undefined; } }

export const refreshList = async () => { const [conversations, projects] = await Promise.all([api.listConversations(get().search), api.listProjects()]); set({ conversations, projects }); };
export const refreshModels = async () => set({ models: await api.listModels().catch(() => []) });
export const saveSettings = async (p: Partial<Settings>) => { const settings = await attempt(() => api.updateSettings(p)); if (settings) set({ settings }); };

export async function open(id: string | null) {
  if (!id) { set({ current: null, messages: [], live: null, activity: '', running: {}, output: {}, changes: [], processes: [], usage: null, permissions: [], questions: [], hosts: [], problem: '' }); return; }
  const v = await attempt(() => api.openConversation(id)); if (!v) return;
  set({ current: v.conversation, messages: v.messages, live: null, activity: v.conversation.status === 'running' ? 'Working' : '', running: {}, output: {}, changes: v.changes, processes: v.processes, usage: v.usage, permissions: v.permissions, questions: v.questions, hosts: v.hosts, problem: '' });
}
export async function newChat(projectId: string | null = null) { const c = await attempt(() => api.createConversation({ projectId })); if (c) { await open(c.id); await refreshList(); } return c; }
export async function reloadCurrent() { const c = get().current; if (c) { const v = await api.openConversation(c.id); set({ messages: v.messages, usage: v.usage, changes: v.changes }); } }

function onEvent(e: AppEvent) {
  const mine = 'conversationId' in e && e.conversationId === get().current?.id;
  switch (e.type) {
    case 'message': if (e.message.conversationId === get().current?.id && !e.message.meta.hidden) set((s) => ({ messages: [...s.messages.filter((m) => m.id !== e.message.id), e.message], live: s.live?.id === e.message.id ? null : s.live })); break;
    case 'delta': if (mine) set((s) => ({ live: s.live?.id === e.messageId ? { ...s.live, content: s.live.content + e.content, thinking: s.live.thinking + e.thinking } : { id: e.messageId, content: e.content, thinking: e.thinking } })); break;
    case 'conversation': {
      const c = e.conversation; const here = get().current?.id === c.id; const stopped = c.status === 'idle' || c.status === 'interrupted';
      set((s) => ({ conversations: s.conversations.map((x) => (x.id === c.id ? c : x)), ...(here ? { current: c, ...(stopped ? { live: null, activity: '', running: {} } : {}) } : {}) })); break;
    }
    case 'conversations': void refreshList(); break;
    case 'activity': if (mine) set({ activity: e.text }); break;
    case 'tool-start': if (mine) set((s) => ({ running: { ...s.running, [e.callId]: e.title } })); break;
    case 'tool-output': if (mine) set((s) => ({ output: { ...s.output, [e.callId]: ((s.output[e.callId] ?? '') + e.chunk).slice(-12000) } })); break;
    case 'tool-end': if (mine) set((s) => { const running = { ...s.running }; delete running[e.callId]; return { running }; }); break;
    case 'permission': if (e.request.conversationId === get().current?.id) set((s) => ({ permissions: [...s.permissions, e.request] })); break;
    case 'question': if (e.request.conversationId === get().current?.id) set((s) => ({ questions: [...s.questions, e.request] })); break;
    case 'request-closed': set((s) => ({ permissions: s.permissions.filter((p) => p.id !== e.id), questions: s.questions.filter((q) => q.id !== e.id) })); break;
    case 'context': if (mine) set({ usage: e.usage }); break;
    case 'file-change': if (e.change.conversationId === get().current?.id) set((s) => ({ changes: [...s.changes.filter((c) => c.id !== e.change.id), e.change].sort((a, b) => a.createdAt - b.createdAt) })); break;
    case 'process': if (e.process.conversationId === get().current?.id) set((s) => ({ processes: [...s.processes.filter((p) => p.id !== e.process.id), e.process] })); break;
    case 'network': if (mine) set((s) => ({ hosts: [...new Set([...s.hosts, e.host])] })); break;
    case 'runtime': set({ runtime: e.status }); if (e.status.state === 'running') void refreshModels(); break;
    case 'pull': set((s) => ({ pulls: { ...s.pulls, [e.model]: e } })); if (e.done) { void refreshModels(); if (!e.error) { toast(`${e.model} is ready.`); setTimeout(() => set((s) => { const pulls = { ...s.pulls }; delete pulls[e.model]; return { pulls }; }), 1500); } } break;
    case 'install': set({ install: e }); break;
    case 'error': if (mine) set({ problem: e.message }); else toast(e.message, 'error'); break;
    case 'mcp': window.dispatchEvent(new CustomEvent('mcp', { detail: e.servers })); break;
  }
}
let started = false;
export async function boot() {
  if (started) return; started = true;
  window.hearth.onEvent(onEvent);
  const [settings, runtime] = await Promise.all([api.getSettings(), api.runtimeStatus()]);
  set({ settings, runtime }); await Promise.all([refreshList(), refreshModels()]); set({ ready: true });
}
