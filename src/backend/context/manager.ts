import fs from 'node:fs';
import type { Attachment, ContextUsage, Conversation, Message } from '@shared/types';
import type { Database } from '../database/db';
import type { ChatMessage } from '../models/ollama';
import { redact } from '../security/redact';
import { clip } from '../services/text';

/** Messages at the end of the conversation that always stay complete. */
const KEEP_FULL = 8;
const BIG_ARGS = new Set(['content', 'old_text', 'new_text', 'command', 'sql']);

export interface Budget { numCtx: number; budget: number }
export interface Built { messages: ChatMessage[]; usage: ContextUsage }
export type Summarize = (prompt: string) => Promise<string>;

/**
 * Decides what the model gets to see.
 *
 * The prompt only ever grows at the end, because the runtime can then reuse everything it has already read. When the budget
 * runs low the history is shortened in two steps: first old tool output is replaced by one line, then old messages are summarized.
 */
export class ContextManager {
  /** Real tokens per estimated token, learned from what the runtime reports for each model. */
  private ratio = new Map<string, number>();
  constructor(private db: Database, private shrink: (b: Buffer) => Buffer = (b) => b) {}
  private small = new Map<string, string>();
  /** Pictures go to the model as base64 text. Made smaller once, then kept, because every step sends them again. */
  private picture(file: string): string[] {
    try {
      const k = `${file}|${fs.statSync(file).mtimeMs}`; let v = this.small.get(k); if (v === undefined) { v = this.shrink(fs.readFileSync(file)).toString('base64'); if (this.small.size > 12) this.small.clear(); this.small.set(k, v); }
      return [v];
    } catch { return []; }
  }

  estimate(text: string, model: string) { return Math.ceil((text.length / 3.6) * (this.ratio.get(model) ?? 1)); }
  calibrate(model: string, estimated: number, actual: number) {
    if (estimated < 500 || actual < 500) return;
    const old = this.ratio.get(model) ?? 1;
    this.ratio.set(model, Math.min(2, Math.max(0.5, old * 0.5 + old * (actual / estimated) * 0.5)));
  }

  private render(m: Message, keepThinking: boolean, maxChars: number): ChatMessage {
    if (m.role === 'tool') {
      const content = m.pruned ? `[Older output removed to save space: ${m.meta.ok === false ? 'failed' : 'succeeded'}${m.meta.summary ? `, ${m.meta.summary}` : ''}. ${clip(m.content.split('\n')[0], 160)}]` : clip(m.content, maxChars);
      return { role: 'tool', content, tool_name: m.toolName ?? '', tool_call_id: m.toolCallId ?? undefined };
    }
    if (m.role === 'assistant') {
      const calls = m.toolCalls.map((c) => ({ id: c.id, function: { name: c.name, arguments: m.pruned ? shorten(c.args) : c.args } }));
      return { role: 'assistant', content: m.content, ...(keepThinking && !m.pruned && m.thinking ? { thinking: m.thinking } : {}), ...(calls.length ? { tool_calls: calls } : {}) };
    }
    const images = m.pruned ? [] : m.attachments.filter((a) => a.kind === 'image').flatMap((a) => this.picture(a.path));
    return { role: 'user', content: clip(`${m.meta.context ? `${m.meta.context}\n\n` : ''}${m.content}`, maxChars), ...(images.length ? { images } : {}) };
  }

  build(c: Conversation, system: string, toolsJson: string, b: Budget, model: string): Built {
    const all = this.db.messages(c.id, c.summaryUpTo);
    const lastUser = all.findLastIndex((m) => m.role === 'user' && !m.meta.hidden);
    const maxChars = Math.floor(b.budget * 0.4 * 3.6);
    const rendered: ChatMessage[] = []; let shown: { images: string[]; names: string[] } = { images: [], names: [] };
    all.forEach((m, i) => {
      rendered.push(this.render(m, i > lastUser, maxChars));
      // Results of tools are only text, so their pictures follow in a message of their own once all results are there.
      if (m.role === 'tool' && !m.pruned) for (const a of m.attachments) { const p = a.kind === 'image' ? this.picture(a.path) : []; if (p.length) { shown.images.push(...p); shown.names.push(a.name); } }
      if (shown.images.length && all[i + 1]?.role !== 'tool') { rendered.push({ role: 'user', content: `[Pictures from the tools above: ${shown.names.join(', ')}]`, images: shown.images }); shown = { images: [], names: [] }; }
    });
    const summary = c.summary ? `Summary of the earlier part of this conversation, which is no longer shown:\n${c.summary}` : '';
    const messages: ChatMessage[] = [{ role: 'system', content: system }, ...(summary ? [{ role: 'user', content: summary }] : []), ...rendered];
    const est = (s: string) => this.estimate(s, model);
    const size = (m: ChatMessage) => est(m.content + (m.thinking ?? '') + (m.tool_calls ? JSON.stringify(m.tool_calls) : '')) + 6 + (m.images?.length ?? 0) * 1200;
    const parts = { system: est(system), tools: est(toolsJson), summary: summary ? est(summary) : 0, messages: rendered.reduce((n, m) => n + size(m), 0) };
    return { messages, usage: { ...parts, used: parts.system + parts.tools + parts.summary + parts.messages, budget: b.budget, limit: b.numCtx, prunedMessages: all.filter((m) => m.pruned).length } };
  }

  /** Like build, but first makes sure the result fits. Returns the messages whose full content the model can no longer see. */
  async prepare(id: string, system: string, toolsJson: string, b: Budget, model: string, summarize: Summarize, onStatus: (s: string) => void, force = false): Promise<Built & { forgotten: string[] }> {
    let c = this.db.conversation(id); let built = this.build(c, system, toolsJson, b, model); const forgotten: string[] = [];
    if (!force && built.usage.used <= b.budget * 0.85) return { ...built, forgotten };

    const all = this.db.messages(id, c.summaryUpTo);
    const old = all.slice(0, Math.max(0, all.length - KEEP_FULL)).filter((m) => !m.pruned && m.role !== 'user');
    if (old.length) {
      onStatus('Shortening old tool output'); this.db.pruneMessages(old.map((m) => m.id));
      forgotten.push(...old.flatMap((m) => [m.toolCallId ?? '', ...m.toolCalls.map((t) => t.id)]));
      built = this.build(c, system, toolsJson, b, model);
    }
    // Going well below the limit avoids doing this again at every step.
    if (!force && built.usage.used <= b.budget * 0.6) return { ...built, forgotten };

    const fresh = this.db.messages(id, c.summaryUpTo); const room = b.budget * 0.35; let cut = fresh.length; let size = 0;
    while (cut > 0) {
      const m = fresh[cut - 1]; const n = this.estimate(m.content + JSON.stringify(m.toolCalls) + m.thinking, model);
      if (size + n > room && cut < fresh.length) break;
      size += n; cut--;
    }
    // A tool result may not be separated from the call it belongs to.
    while (cut < fresh.length && fresh[cut].role === 'tool') cut++;
    if (cut >= fresh.length) { cut = fresh.length - 1; while (cut > 0 && fresh[cut].role === 'tool') cut--; }
    if (cut > 0) {
      onStatus('Summarizing earlier messages');
      const part = fresh.slice(0, cut); const summary = await this.summarize(c, part, b, summarize);
      forgotten.push(...part.flatMap((m) => [m.toolCallId ?? '', ...m.toolCalls.map((t) => t.id)]));
      c = this.db.updateConversation(id, { summary, summaryUpTo: part.at(-1)!.seq });
      built = this.build(c, system, toolsJson, b, model);
    }
    return { ...built, forgotten };
  }

  private async summarize(c: Conversation, part: Message[], b: Budget, run: Summarize): Promise<string> {
    const line = (m: Message) => {
      if (m.role === 'user') return m.meta.hidden ? '' : `USER: ${clip(m.content, 2500)}`;
      if (m.role === 'tool') return `RESULT ${m.toolName} (${m.meta.ok === false ? 'failed' : 'ok'}): ${clip(m.content, m.meta.ok === false ? 700 : 300)}`;
      return [m.content && `ASSISTANT: ${clip(m.content, 1200)}`, ...m.toolCalls.map((t) => `CALL ${t.name} ${clip(JSON.stringify(shorten(t.args)), 300)}`)].filter(Boolean).join('\n');
    };
    let log = part.map(line).filter(Boolean).join('\n');
    const max = Math.floor(b.budget * 0.6 * 3.2);
    if (log.length > max) log = `${log.slice(0, Math.floor(max * 0.3))}\n[...]\n${log.slice(-Math.floor(max * 0.7))}`;
    const earlier = sections(c.summary);
    let notes = '';
    try {
      notes = (await run(`You keep the working notes of an AI assistant that is in the middle of a task. Merge the earlier notes and the new activity into updated notes. Another assistant must be able to continue from them alone. Keep exact file paths, names, commands, versions, ports and error texts. Leave out anything that no longer matters. Do not invent anything and do not claim success without a result that shows it.

Use these headings, short bullet points, at most 600 words:
Decisions and architecture
Done and verified
Done but not verified
Files
Open problems
Next step

EARLIER NOTES:
${earlier.notes || '(none)'}

NEW ACTIVITY:
${log}`)).trim();
    } catch (e) { if ((e as Error).name === 'AbortError') throw e; }
    if (notes.length < 40) notes = clip(`${earlier.notes}\n${log}`, 6000);
    // What the user asked for is copied word for word. It must not depend on how well the model summarizes.
    const asked = [...earlier.requests, ...part.filter((m) => m.role === 'user' && !m.meta.hidden).map((m) => clip(m.content.replace(/\s*\n\s*/g, ' / '), 1500))];
    while (asked.length > 2 && asked.join('').length > 6000) asked.splice(1, 1);
    const plan = c.plan.length ? `\n\n${PLAN}\n${c.plan.map((s) => `- [${s.status}] ${s.title}`).join('\n')}` : '';
    return `${REQUESTS}\n${asked.map((a) => `- ${a}`).join('\n')}${plan}\n\n${NOTES}\n${redact(clip(notes, 9000))}`;
  }
}

const REQUESTS = '## What the user asked for, in their words'; const PLAN = '## Plan'; const NOTES = '## Notes';
function sections(summary: string): { requests: string[]; notes: string } {
  const i = summary.indexOf(`${NOTES}\n`); if (i < 0) return { requests: [], notes: summary };
  const head = summary.slice(REQUESTS.length, i).split(`\n${PLAN}`)[0];
  return { requests: head.split('\n').filter((l) => l.startsWith('- ')).map((l) => l.slice(2)), notes: summary.slice(i + NOTES.length + 1) };
}
function shorten(args: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(args).map(([k, v]) => [k, typeof v === 'string' && BIG_ARGS.has(k) && v.length > 200 ? `${v.slice(0, 80)}... [${v.length} characters, read the file to see the current text]` : v]));
}

/** Text files are placed in the message itself when small, otherwise the model is told where to find them. */
export function attachmentText(list: Attachment[]): string {
  let room = 24000;
  return list.map((a) => {
    if (a.kind === 'image') return `[Attached image: ${a.name}, file ${a.path}]`;
    if (a.kind === 'text' && a.size < 200000) {
      const t = redact(fs.readFileSync(a.path, 'utf8'));
      if (t.length <= room) { room -= t.length; return `<attached_file path="${a.path}">\n${t}\n</attached_file>`; }
    }
    return `[Attached file: ${a.path} (${a.size} bytes). Use ${a.kind === 'document' ? 'read_document' : 'read_file'} to see it.]`;
  }).join('\n');
}
