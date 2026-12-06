// Types shared by the engine, the Electron main process and the interface.
import type { BenchmarkResult, BenchPart, GpuInfo, HardwareOverrides } from './platform';

export type Role = 'user' | 'assistant' | 'tool';
/** full: no limits and no questions. What is never allowed stays forbidden. */
export type PermissionMode = 'ask' | 'auto' | 'full' | 'readonly';
export type RunStatus = 'idle' | 'running' | 'waiting' | 'paused' | 'interrupted';
export const isBusy = (c: { status: RunStatus } | null | undefined) => c?.status === 'running' || c?.status === 'waiting' || c?.status === 'paused';
/** What the user decided about one tool. Tools without an entry follow the normal rules. Nothing here can skip a safety question. */
export type ToolRule = 'ask' | 'off';
export type Risk = 'safe' | 'ask' | 'danger' | 'blocked';

export interface ToolCall { id: string; name: string; args: Record<string, unknown> }
export interface Attachment { name: string; path: string; kind: 'text' | 'image' | 'document' | 'other'; size: number }
export interface MessageMeta {
  promptTokens?: number; outputTokens?: number; tokensPerSecond?: number; durationMs?: number; model?: string;
  ok?: boolean; summary?: string; error?: string; stopped?: boolean; context?: string; hidden?: boolean;
}
export interface Message {
  id: string; conversationId: string; seq: number; role: Role; content: string; thinking: string;
  toolCalls: ToolCall[]; toolCallId: string | null; toolName: string | null; attachments: Attachment[]; meta: MessageMeta;
  pruned: boolean; createdAt: number;
}
export interface PlanStep { title: string; status: 'pending' | 'in_progress' | 'done' | 'skipped' }
export interface Conversation {
  id: string; title: string; projectId: string | null; favorite: boolean; workspace: string; model: string | null;
  mode: PermissionMode; status: RunStatus; plan: PlanStep[]; summary: string; summaryUpTo: number;
  inputTokens: number; outputTokens: number; createdAt: number; updatedAt: number; archived: boolean;
  /** The conversation this one was branched from. */
  parentId: string | null;
}
export interface ProjectSettings { mode: PermissionMode | null; model: string | null; toolRules: Record<string, ToolRule> }
export interface Project { id: string; name: string; path: string; instructions: string; createdAt: number; settings: ProjectSettings }
export interface ProjectTask { id: string; title: string; status: RunStatus; done: number; steps: number; files: number; tokens: number; updatedAt: number; archived: boolean }
export interface ProjectPage { project: Project; tasks: ProjectTask[]; memories: Memory[]; docs: string[]; index: { files: number; updatedAt: number; complete: boolean } }
export interface FoundMessage { conversationId: string; title: string; messageId: string; role: Role; before: string; match: string; after: string; createdAt: number }
export interface StoragePart { id: string; name: string; path: string; bytes: number; clearable: boolean }

export const MEMORY_CATEGORIES = ['preference', 'project', 'decision', 'task', 'progress', 'discovery'] as const;
export type MemoryCategory = (typeof MEMORY_CATEGORIES)[number];
export interface Memory { id: string; category: MemoryCategory; projectId: string | null; content: string; createdAt: number; updatedAt: number }

export interface McpServerConfig {
  id: string; name: string; transport: 'stdio' | 'http'; command: string; args: string[]; env: Record<string, string>; url: string;
  enabled: boolean; approvedTools: string[];
}
export interface McpToolInfo { name: string; description: string; readOnly: boolean; approved: boolean }
export interface McpServerState extends McpServerConfig { status: 'off' | 'connecting' | 'connected' | 'error'; error: string; tools: McpToolInfo[] }
/** A reminder, or a task the assistant does by itself at a time. Only while Hearth is open. */
export interface Schedule {
  id: string; kind: 'task' | 'reminder'; text: string; repeat: 'once' | 'daily' | 'weekdays' | 'weekly';
  /** HH:MM in local time. */ time: string; /** For weekly: 0 is Sunday. */ days: number[]; /** For once: the moment. */ at: number;
  conversationId: string | null; workspace: string; nextRun: number; lastRun: number | null; createdAt: number;
}
export interface CustomTool { id: string; name: string; description: string; parameters: { name: string; description: string }[]; command: string; enabled: boolean }

export interface Settings {
  setupDone: boolean; model: string; numCtx: number; temperature: number; topP: number; maxOutput: number; thinking: boolean;
  contextBudget: number; maxSteps: number; maxMinutes: number; commandTimeoutSec: number; mode: PermissionMode; internet: boolean; browserVisible: boolean;
  workspaceRoot: string; extraFolders: string[]; instructions: string; memoryEnabled: boolean; userName: string;
  ollamaUrl: string; ollamaExe: string; modelsDir: string; browsersDir: string; keepAliveMin: number;
  /** Address of another model server on this computer, or empty. */
  serverUrl: string; topK: number; hardware: HardwareOverrides; integratedGpu: boolean;
  /** Layers on the graphics card. -1 lets the runtime decide. */
  gpuLayers: number; spreadGpus: boolean;
  toolRules: Record<string, ToolRule>;
  /** Own keys for commands of the interface. An empty text means no key. */
  shortcuts: Record<string, string>;
  startWith: 'new' | 'last'; /** A message of the system when a task is finished and Hearth is not in front. */ notifyDone: boolean; /** Names of the suggestions the start page does not show. */ hiddenIdeas: string[]; /** The button that opens the Ko-fi page of the maker. */ supportButton: boolean; openAtLogin: boolean; preloadModel: boolean; checkUpdates: boolean;
  /** Programs on this computer that make pictures and write down speech. Empty means there is none. */
  imageUrl: string; imageApi: 'openai' | 'webui'; imageModel: string; speechUrl: string; speechModel: string;
  /** Name of a voice of the system for reading aloud, and its speed. */
  voice: string; voiceRate: number;
}

export interface ModelInfo { name: string; size: number; modifiedAt: string; parameterSize: string; quantization: string; family: string; digest: string }
export interface ModelDetails { name: string; contextLength: number; capabilities: string[]; parameterSize: string; quantization: string; architecture: string; layers: number; experts: number; expertsUsed: number; cachePerToken: number; license: string }
export interface ModelTest {
  ok: boolean; generates: boolean; toolCalls: boolean; contextOk: boolean; gpuPercent: number; tokensPerSecond: number; loadedContext: number; sizeBytes: number; notes: string[];
}
export interface LoadedModel { name: string; size: number; sizeVram: number; contextLength: number }
export interface HardwareStatus { ramTotal: number; ramFree: number; gpus: GpuInfo[]; loaded: LoadedModel[] }
export interface BenchProgress { model: string; part: BenchPart; text: string; done: number; total: number }
export interface RuntimeStatus { state: 'missing' | 'stopped' | 'starting' | 'running' | 'error'; version: string; error: string; url: string; exe: string }

export interface PermissionRequest {
  id: string; conversationId: string; tool: string; title: string; detail: string; reasons: string[]; risk: 'ask' | 'danger';
  /** Rule offered for "always allow in this conversation"; null when it must be asked every time. */
  rule: string | null;
}
export interface Question { question: string; options: string[] }
export interface QuestionRequest { id: string; conversationId: string; questions: Question[] }
export interface FileChange { id: string; conversationId: string; path: string; kind: 'created' | 'modified' | 'deleted' | 'moved'; added: number; removed: number; createdAt: number; reverted: boolean }
export interface ProcessInfo { id: string; conversationId: string; command: string; pid: number; running: boolean; exitCode: number | null; startedAt: number; output: string }
export interface LogEntry { id: number; conversationId: string; tool: string; detail: string; decision: string; ok: boolean; ms: number; createdAt: number }
export interface ContextUsage { used: number; budget: number; limit: number; system: number; tools: number; summary: number; messages: number; prunedMessages: number }

/** How a copy of Hearth gets a new version: through its installer, by replacing the AppImage, or by hand. */
export type UpdateWay = 'installer' | 'appimage' | 'manual';
/** The built-in picture generator. `size` is what still has to be downloaded. */
export interface SpeechStatus { state: 'unsupported' | 'missing' | 'installing' | 'ready'; what: string; completed: number; total: number; size: number; error: string }
export interface PicturesStatus { state: 'unsupported' | 'missing' | 'installing' | 'ready'; what: string; completed: number; total: number; size: number; error: string }
export interface UpdateStatus { state: 'idle' | 'checking' | 'current' | 'available' | 'downloading' | 'ready' | 'error'; current: string; version: string; notes: string; page: string; way: UpdateWay; completed: number; total: number; error: string; checkedAt: number }

export type AppEvent =
  | { type: 'message'; message: Message }
  | { type: 'delta'; conversationId: string; messageId: string; content: string; thinking: string }
  | { type: 'conversation'; conversation: Conversation }
  | { type: 'conversations' }
  | { type: 'activity'; conversationId: string; text: string }
  | { type: 'tool-start'; conversationId: string; callId: string; tool: string; title: string }
  | { type: 'tool-output'; conversationId: string; callId: string; chunk: string }
  | { type: 'tool-end'; conversationId: string; callId: string; ok: boolean }
  | { type: 'permission'; request: PermissionRequest }
  | { type: 'question'; request: QuestionRequest }
  | { type: 'request-closed'; id: string }
  | { type: 'context'; conversationId: string; usage: ContextUsage }
  | { type: 'file-change'; change: FileChange }
  | { type: 'process'; process: ProcessInfo }
  | { type: 'network'; conversationId: string; host: string }
  | { type: 'runtime'; status: RuntimeStatus }
  | { type: 'pull'; model: string; status: string; completed: number; total: number; done: boolean; error: string }
  | { type: 'install'; status: string; completed: number; total: number; done: boolean; error: string }
  | { type: 'mcp'; servers: McpServerState[] }
  | { type: 'update'; status: UpdateStatus }
  | { type: 'pictures'; status: PicturesStatus }
  | { type: 'speech'; status: SpeechStatus }
  | { type: 'benchmark'; progress: BenchProgress | null; result: BenchmarkResult | null; error: string }
  | { type: 'error'; conversationId: string; message: string }
  /** A task has ended by itself, not because the user stopped it. */
  | { type: 'done'; conversationId: string; title: string; text: string; ok: boolean }
  | { type: 'reminder'; text: string; conversationId: string | null }
  | { type: 'schedules' }
  /** Remote access changed: a device signed in or out, or a setting. */
  | { type: 'remote' };

export interface TailscaleState {
  installed: boolean; running: boolean; signedIn: boolean; /** The name of this PC in Tailscale, such as pc.example.ts.net. */ name: string; ips: string[];
  /** Whether Funnel is allowed for this network; null when Tailscale does not say. */ funnelAllowed: boolean | null; funnelOn: boolean;
  /** What else Tailscale serves at https://name/, which Hearth then leaves alone. */ otherOn443: string; error: string;
}
export interface RemoteDevice { id: string; device: string; address: string; createdAt: number; lastSeen: number; online: boolean }
export interface RemoteAddress { kind: 'internet' | 'home' | 'pc'; url: string; note: string }
export interface RemoteStatus {
  enabled: boolean; lan: boolean; funnel: boolean; port: number; hasPassword: boolean;
  /** True while Hearth listens. */ running: boolean; error: string; funnelError: string; funnelLink: string;
  addresses: RemoteAddress[]; fingerprint: string; devices: RemoteDevice[]; tailscale: TailscaleState;
}
/** The dashboard of the PC. Nothing that names the PC, its user or its folders. */
export interface ServerStatus {
  version: string; uptimeSec: number; cpuPercent: number | null; ramTotal: number; ramUsed: number;
  gpus: { name: string; utilization: number | null; vramTotal: number; vramUsed: number | null }[];
  storage: { what: string; free: number; total: number }[];
  runtime: RuntimeStatus['state']; model: string; loaded: LoadedModel[]; installed: number;
  working: number; waiting: number; devices: number;
}

export interface ConversationView {
  conversation: Conversation; messages: Message[]; changes: FileChange[]; processes: ProcessInfo[];
  usage: ContextUsage; permissions: PermissionRequest[]; questions: QuestionRequest[]; hosts: string[];
  /** The answer the model is writing right now, so far. */
  live: { id: string; content: string; thinking: string } | null;
}
export interface PermissionAnswer { allow: boolean; always: boolean; note?: string }
