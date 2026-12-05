import type { AppEvent, Conversation, Settings } from '@shared/types';
import type { Database } from '../database/db';
import type { Broker } from '../security/broker';
import type { MemoryStore } from '../memory/store';
import type { BrowserService } from './browser';
import type { ProcessManager } from './processes';
import type { FileHistory } from './history';
import type { Listener } from '../services/listen';
import type { Pictures } from '../services/pictures';
import type { ProjectIndex } from '../services/projectindex';

/** What only the desktop app can do. The tests run without it. */
export interface Host {
  /** Turns a page without scripts into a PDF. */
  pdf?: (html: string) => Promise<Buffer>;
  /** Makes a large picture smaller, because the model does not see more in it and it fills the context. */
  shrink?: (picture: Buffer) => Buffer;
  /** Encrypts with the account of the user, so nobody else can read it. */
  seal?: (text: string) => string; unseal?: (sealed: string) => string;
  /** Why nothing can be encrypted on this computer. Secret values are then refused. */
  noSeal?: string;
  /** The text clipboard of the system. */
  clipboard?: { read: () => Promise<string> | string; write: (text: string) => unknown };
  /** A PNG of the main screen. */
  screenshot?: () => Promise<Buffer>;
  /** Reads the text in pictures, on this computer. */
  ocr?: (files: string[], signal?: AbortSignal) => Promise<({ text: string } | { error: string })[]>;
  /** Draws an SVG picture as PNG. */
  svgToPng?: (svg: string, width: number, height: number) => Promise<Buffer>;
}
export interface Services {
  host: Host;
  db: Database; broker: Broker; memory: MemoryStore; browser: BrowserService; processes: ProcessManager; history: FileHistory; index: ProjectIndex; pictures: Pictures; listener: Listener;
  settings: () => Settings; emit: (e: AppEvent) => void; dataDir: string;
  /** Moves a file or folder to the recycle bin. */
  trash: (path: string) => Promise<void>;
}
/** What the assistant has seen and made in one conversation. Kept in memory, rebuilt as needed. */
export interface SessionState {
  /** Real path (lower case) to the content hash the model last saw, and the message that holds it. */
  seen: Map<string, { hash: string; range: string; callId: string }>;
  created: Set<string>; downloads: Set<string>; hosts: Set<string>;
  /** Files changed since the last command ran, used to insist on verification. */
  unverified: Set<string>;
  grantedFiles: Set<string>;
}
export const newSession = (): SessionState => ({ seen: new Map(), created: new Set(), downloads: new Set(), hosts: new Set(), unverified: new Set(), grantedFiles: new Set() });

export interface ToolContext { services: Services; conversation: Conversation; state: SessionState; signal: AbortSignal; callId: string; roots: string[]; /** Whether the model can look at pictures. */ sees: boolean; onOutput: (chunk: string) => void; decisions: string[] }
export interface ToolResult { ok: boolean; content: string; summary?: string; /** Picture files the model should see. */ images?: string[] }
export interface Tool {
  name: string; description: string; parameters: JsonSchema;
  /** Short text for the interface, such as "Read src/app.ts". */
  title: (args: any) => string;
  readOnly?: boolean; /** Only offered to models with this ability. */ needs?: 'vision'; /** `painter` tells whether the built-in picture generator is installed, `host` what the app can do. */ hidden?: (s: Settings, c?: Conversation, x?: { painter: boolean; listener: boolean; host: Host }) => boolean;
  run: (args: any, ctx: ToolContext) => Promise<ToolResult>;
}
export interface JsonSchema { type: string; properties?: Record<string, any>; required?: string[]; items?: any; enum?: string[]; description?: string; [k: string]: unknown }
export const ok = (content: string, summary?: string): ToolResult => ({ ok: true, content, summary });
export const fail = (content: string, summary?: string): ToolResult => ({ ok: false, content: content.startsWith('Error') ? content : `Error: ${content}`, summary });

export async function confirm(ctx: ToolContext, r: { tool: string; title: string; detail: string; reasons: string[]; risk: 'ask' | 'danger'; rule: string | null }): Promise<string | null> {
  if (ctx.services.broker.hasRule(ctx.conversation.id, r.rule)) { ctx.decisions.push('allowed by earlier approval'); return null; }
  // The user chose to be asked nothing. The activity log still shows what was allowed this way.
  if (ctx.conversation.mode === 'full') { ctx.decisions.push('allowed by full autonomy'); return null; }
  const a = await ctx.services.broker.askPermission({ ...r, conversationId: ctx.conversation.id }, ctx.signal);
  ctx.decisions.push(a.allow ? (a.always && r.rule ? 'approved for this conversation' : 'approved once') : 'denied');
  return a.allow ? null : `The user did not allow this.${a.note ? ` They said: "${a.note}"` : ''} Do not try the same thing another way. Choose a different approach or ask the user.`;
}
