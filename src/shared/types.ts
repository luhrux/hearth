// Types shared by the engine, the Electron main process and the interface.

export type Role = 'user' | 'assistant' | 'tool';
export type PermissionMode = 'ask' | 'auto' | 'readonly';
export type RunStatus = 'idle' | 'running' | 'waiting' | 'interrupted';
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
  inputTokens: number; outputTokens: number; createdAt: number; updatedAt: number;
}
export interface Project { id: string; name: string; path: string; instructions: string; createdAt: number }

export const MEMORY_CATEGORIES = ['preference', 'project', 'decision', 'task', 'progress', 'discovery'] as const;
export type MemoryCategory = (typeof MEMORY_CATEGORIES)[number];
export interface Memory { id: string; category: MemoryCategory; projectId: string | null; content: string; createdAt: number; updatedAt: number }

export interface McpServerConfig {
  id: string; name: string; transport: 'stdio' | 'http'; command: string; args: string[]; env: Record<string, string>; url: string;
  enabled: boolean; approvedTools: string[];
}
export interface McpToolInfo { name: string; description: string; readOnly: boolean; approved: boolean }
export interface McpServerState extends McpServerConfig { status: 'off' | 'connecting' | 'connected' | 'error'; error: string; tools: McpToolInfo[] }
export interface CustomTool { id: string; name: string; description: string; parameters: { name: string; description: string }[]; command: string; enabled: boolean }

export interface Settings {
  setupDone: boolean; model: string; numCtx: number; temperature: number; topP: number; maxOutput: number; thinking: boolean;
  contextBudget: number; maxSteps: number; maxMinutes: number; commandTimeoutSec: number; mode: PermissionMode; internet: boolean; browserVisible: boolean;
  workspaceRoot: string; extraFolders: string[]; instructions: string; memoryEnabled: boolean; userName: string;
  ollamaUrl: string; ollamaExe: string; modelsDir: string; browsersDir: string; keepAliveMin: number;
}

export interface ModelInfo { name: string; size: number; modifiedAt: string; parameterSize: string; quantization: string; family: string }
export interface ModelDetails { name: string; contextLength: number; capabilities: string[]; parameterSize: string; quantization: string }
export interface ModelTest {
  ok: boolean; generates: boolean; toolCalls: boolean; contextOk: boolean; gpuPercent: number; tokensPerSecond: number; loadedContext: number; sizeBytes: number; notes: string[];
}
export interface CatalogModel { name: string; label: string; sizeGb: number; description: string; recommended: boolean }
export interface LoadedModel { name: string; size: number; sizeVram: number; contextLength: number }
export interface HardwareStatus {
  os: string; cpu: string; cores: number; ramTotal: number; ramFree: number;
  gpu: { name: string; driver: string; vramTotal: number; vramUsed: number; utilization: number; temperature: number } | null;
  loaded: LoadedModel[]; disks: { name: string; free: number }[];
}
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
  | { type: 'error'; conversationId: string; message: string };

export interface ConversationView {
  conversation: Conversation; messages: Message[]; changes: FileChange[]; processes: ProcessInfo[];
  usage: ContextUsage; permissions: PermissionRequest[]; questions: QuestionRequest[]; hosts: string[];
}
export interface PermissionAnswer { allow: boolean; always: boolean; note?: string }
