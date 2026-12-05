import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Attachment, Conversation, Message, MessageMeta, ToolCall, ToolRule } from '@shared/types';
import { type ContextManager } from '../context/manager';
import type { ModelBackend } from '../models/backend';
import { OllamaError, type ChatRequest, type ChatResult } from '../models/ollama';
import { Cancelled } from '../security/broker';
import { redact } from '../security/redact';
import { clip } from '../services/text';
import { confirm, type JsonSchema, type Services, type SessionState, type Tool, type ToolContext, type ToolResult } from '../tools/types';

/** Tools that only look at something and cannot get in each other's way. */
const PARALLEL = new Set(['list_dir', 'read_file', 'read_document', 'view_image', 'search_files', 'search_project', 'project_overview', 'web_search', 'web_fetch', 'recall']);

export interface AgentDeps {
  services: Services; client: ModelBackend; context: ContextManager;
  tools: (c: Conversation) => Tool[]; system: (c: Conversation, canUseTools: boolean) => string; rule: (c: Conversation, tool: string) => ToolRule | undefined;
  /** Waits here while the user has paused the task. */
  gate: (id: string, signal: AbortSignal) => Promise<void>; state: (id: string) => SessionState;
  /** Time spent waiting for the user does not count against the time limit. */
  waited: (id: string) => number;
}
const pictures = (files: string[] = []): Attachment[] => files.flatMap((f) => { try { return [{ name: path.basename(f), path: f, kind: 'image' as const, size: fs.statSync(f).size }]; } catch { return []; } });
export type RunEnd = 'finished' | 'stopped' | 'limit' | 'error';

/** Repairs the argument types small models get wrong, then checks that required values are there. */
export function coerceArgs(schema: JsonSchema, args: Record<string, unknown>): { args: Record<string, any>; error?: string } {
  const out: Record<string, any> = { ...args };
  for (const [k, p] of Object.entries(schema.properties ?? {})) {
    const v = out[k];
    if (v === null || v === undefined) { delete out[k]; continue; }
    if (typeof v === 'string' && p.type !== 'string') {
      if ((p.type === 'integer' || p.type === 'number') && v.trim() && !Number.isNaN(Number(v))) out[k] = Number(v);
      else if (p.type === 'boolean') out[k] = /^(true|yes|1)$/i.test(v);
      else if (p.type === 'array' || p.type === 'object') try { out[k] = JSON.parse(v); } catch { /* the tool reports it */ }
    } else if (p.type === 'string' && typeof v !== 'string') out[k] = typeof v === 'object' ? JSON.stringify(v, null, 2) : String(v);
  }
  const missing = (schema.required ?? []).filter((k) => out[k] === undefined);
  return { args: out, error: missing.length ? `Missing ${missing.map((m) => `"${m}"`).join(', ')}. Expected: ${Object.entries(schema.properties ?? {}).map(([k, p]) => `${k} (${p.type}${schema.required?.includes(k) ? '' : ', optional'})`).join(', ')}` : undefined };
}

export class Agent {
  constructor(private d: AgentDeps) {}

  private addTool(c: Conversation, call: ToolCall, r: ToolResult, ms: number) {
    const { db, emit } = this.d.services;
    emit({ type: 'message', message: db.addMessage({ conversationId: c.id, role: 'tool', content: r.content, attachments: pictures(r.images), toolCallId: call.id, toolName: call.name, meta: { ok: r.ok, summary: r.summary, durationMs: ms } }) });
  }
  private nudge(id: string, content: string) { this.d.services.db.addMessage({ conversationId: id, role: 'user', content, meta: { hidden: true } }); }

  /** A run that was cut off can leave calls without results, which models do not accept. */
  private closeOpenCalls(id: string) {
    const { db } = this.d.services; const all = db.messages(id); const last = all.findLast((m) => m.role === 'assistant');
    if (!last?.toolCalls.length) return;
    const answered = new Set(all.filter((m) => m.role === 'tool' && m.seq > last.seq).map((m) => m.toolCallId));
    if (all.some((m) => m.role === 'user' && m.seq > last.seq)) return;
    const c = db.conversation(id);
    for (const call of last.toolCalls) if (!answered.has(call.id)) this.addTool(c, call, { ok: false, content: 'Error: This was interrupted before it finished. Check the current state before doing it again.', summary: 'interrupted' }, 0);
  }

  async run(id: string, signal: AbortSignal): Promise<RunEnd> {
    const { db, emit, settings } = this.d.services; const { client, context } = this.d;
    this.closeOpenCalls(id);
    const started = Date.now(); const waitedBefore = this.d.waited(id); const state = this.d.state(id);
    const nudges = { plan: 0, verify: 0, empty: 0, cut: 0, review: 0 }; let wroteProgram = false; const repeats = new Map<string, { n: number; result: string }>(); let failures = 0;

    for (let step = 0; ; step++) {
      await this.d.gate(id, signal);
      const s = settings(); const c = db.conversation(id); const model = c.model ?? s.model;
      const free = c.mode === 'full';
      if (!free && step >= s.maxSteps) { emit({ type: 'error', conversationId: id, message: `Paused after ${s.maxSteps} steps, the limit in Settings. Press Continue to go on.` }); return 'limit'; }
      if (!free && Date.now() - started - (this.d.waited(id) - waitedBefore) > s.maxMinutes * 60000) { emit({ type: 'error', conversationId: id, message: `Paused after ${s.maxMinutes} minutes, the limit in Settings. Press Continue to go on.` }); return 'limit'; }

      const details = await client.show(model); const numCtx = Math.min(s.numCtx, details.contextLength || s.numCtx); const able = details.capabilities.includes('tools'); const sees = details.capabilities.includes('vision');
      const tools = able ? this.d.tools(c).filter((t) => t.needs !== 'vision' || sees) : []; const schemas = tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } }));
      const budget = { numCtx, budget: Math.floor(numCtx * s.contextBudget) - Math.min(2048, Math.floor(numCtx * 0.1)) };
      const base = { model, numCtx, temperature: s.temperature, topP: s.topP, keepAliveMin: s.keepAliveMin };
      const summarize = async (prompt: string) => (await client.chat({ ...base, messages: [{ role: 'user', content: prompt }], think: false, maxOutput: 1800, temperature: 0.2 }, signal, () => undefined)).content;
      const prep = (force: boolean) => context.prepare(id, this.d.system(c, able), JSON.stringify(schemas), budget, model, summarize, (text) => emit({ type: 'activity', conversationId: id, text }), force);
      const built = await prep(false);
      const forget = (ids: string[]) => { const gone = new Set(ids); for (const v of state.seen.values()) if (gone.has(v.callId)) v.range = 'gone'; };
      forget(built.forgotten);
      emit({ type: 'context', conversationId: id, usage: built.usage });
      emit({ type: 'activity', conversationId: id, text: step ? 'Thinking about the result' : 'Thinking' });

      let r: ChatResult;
      try { [, r] = await this.stream(id, { ...base, messages: built.messages, tools: schemas, think: s.thinking, maxOutput: Math.max(1024, Math.min(s.maxOutput, numCtx - built.usage.used - 128)) }, signal); } catch (e) {
        // The estimate can be wrong. When the runtime says the prompt is too long, shorten the history and try once more.
        if (!(e instanceof OllamaError) || !/context|too long|exceed/i.test(e.message)) throw e;
        const again = await prep(true); forget(again.forgotten);
        [, r] = await this.stream(id, { ...base, messages: again.messages, tools: schemas, think: s.thinking, maxOutput: Math.max(1024, Math.min(s.maxOutput, numCtx - again.usage.used - 128)) }, signal);
      }
      context.calibrate(model, built.usage.used, r.promptTokens);
      db.addTokens(id, r.promptTokens, r.outputTokens);
      emit({ type: 'conversation', conversation: db.conversation(id) });
      emit({ type: 'context', conversationId: id, usage: { ...built.usage, used: r.promptTokens + r.outputTokens || built.usage.used } });

      if (!r.toolCalls.length) {
        if (r.doneReason === 'length' && nudges.cut++ < 3) { this.nudge(id, 'Your last answer was cut off because it was too long. Continue, and write large files in several smaller parts.'); continue; }
        if (!r.content.trim()) { if (nudges.empty++ < 2) { this.nudge(id, 'Your last answer was empty. Continue with the next tool call, or write your final answer.'); continue; } throw new Error('The model keeps giving empty answers. Try again, or choose another model.'); }
        if (c.mode !== 'readonly' && tools.length) {
          // Finishing early and claiming untested work are the typical faults of small models, so both are checked once.
          const open = db.conversation(id).plan.filter((p) => p.status === 'pending' || p.status === 'in_progress');
          if (state.unverified.size && nudges.verify++ < 1) { this.nudge(id, `You changed ${[...state.unverified].slice(0, 5).join(', ')} but have not run anything since. Run the program, a test or a build now to check it. If that is impossible, say clearly in your final answer that it was not tested.`); continue; }
          if (open.length && step > 0 && !/\?\s*$/.test(r.content.trim()) && nudges.plan++ < 2) { this.nudge(id, `Your plan still has open steps: ${open.map((p) => p.title).join('; ')}. Do them now. If they are already done or not needed, update the plan and then give your final answer.`); continue; }
          // Running a program only proves that it runs. A second look at the request finds details that were missed.
          if (wroteProgram && !/\?\s*$/.test(r.content.trim()) && nudges.review++ < 1) {
            const request = db.messages(id).filter((m) => m.role === 'user' && !m.meta.hidden).at(-1)?.content ?? '';
            this.nudge(id, `Before you finish, compare your work with the request once more:\n<request>\n${clip(request, 4000)}\n</request>\nGo through it detail by detail: names, arguments, behavior and exact output format. Does the program really use its arguments and input, or is something fixed to your own example? If you are not sure, run it with different input. Fix what differs. Then give your complete final report again, without mentioning this check.`); continue;
          }
        }
        return 'finished';
      }

      const runCall = async (call: ToolCall) => {
        const tool = tools.find((t) => t.name === call.name); const t0 = Date.now();
        const fixed = tool ? coerceArgs(tool.parameters, call.args) : { args: call.args, error: undefined };
        const title = tool ? clip(redact(String(tool.title(fixed.args))), 200) : call.name;
        emit({ type: 'tool-start', conversationId: id, callId: call.id, tool: call.name, title }); emit({ type: 'activity', conversationId: id, text: title });
        const ctx: ToolContext = {
          services: this.d.services, conversation: db.conversation(id), state, signal, callId: call.id, roots: [c.workspace, ...s.extraFolders], sees, decisions: [],
          onOutput: (chunk) => emit({ type: 'tool-output', conversationId: id, callId: call.id, chunk }),
        };
        let res: ToolResult;
        if (!tool) res = { ok: false, content: `Error: There is no tool "${call.name}". Available: ${tools.map((t) => t.name).join(', ')}` };
        else if (fixed.error) res = { ok: false, content: `Error: ${fixed.error}` };
        else try {
          // The user's own rule for this tool comes first. The tool still asks its own safety questions afterwards.
          const no = this.d.rule(c, tool.name) === 'ask' ? await confirm(ctx, { tool: tool.name, title: `Use the tool ${tool.name}`, detail: clip(redact(title), 1500), reasons: ['You chose to be asked before this tool is used.'], risk: 'ask', rule: `tool:${tool.name}` }) : null;
          res = no ? { ok: false, content: `Error: ${no}` } : await tool.run(fixed.args, ctx); if (signal.aborted) throw new Cancelled();
        } catch (e) {
          if (signal.aborted || e instanceof Cancelled) { db.log({ conversationId: id, tool: call.name, detail: title, decision: 'stopped', ok: false, ms: Date.now() - t0 }); throw new Cancelled(); }
          res = { ok: false, content: `Error: ${(e as Error).message}` };
        }
        return { call, args: fixed.args, title, res, ms: Date.now() - t0, decisions: ctx.decisions };
      };
      for (let i = 0; i < r.toolCalls.length;) {
        if (signal.aborted) throw new Cancelled(); await this.d.gate(id, signal);
        // Neighbouring calls that only look at something run at the same time. Everything else keeps its order.
        let n = 1; if (PARALLEL.has(r.toolCalls[i].name)) while (n < 4 && i + n < r.toolCalls.length && PARALLEL.has(r.toolCalls[i + n].name)) n++;
        const settled = await Promise.allSettled(r.toolCalls.slice(i, i + n).map(runCall)); i += n;
        const bad = settled.find((x) => x.status === 'rejected'); if (bad) throw bad.reason;
        for (const x of settled) {
          const { call, args, title, res, ms, decisions } = (x as PromiseFulfilledResult<Awaited<ReturnType<typeof runCall>>>).value;
          if (res.ok && call.name === 'write_file' && /\.(m?[jt]sx?|cjs|py|ps1|cs|rs|go|java|cpp|c|php|rb|lua)$/i.test(String(args.path ?? ''))) wroteProgram = true;
          const sig = `${call.name} ${JSON.stringify(call.args)}`; const prev = repeats.get(sig); const plain = res.content.replace(/\d+(\.\d+)?s\b/g, '');
          const same = prev && prev.result === plain ? prev.n + 1 : 1; repeats.set(sig, { n: same, result: plain });
          failures = res.ok ? 0 : failures + 1;
          if (same >= 3) res.content += `\n[You have made this exact call ${same} times with the same result. Repeating it will not help. Do something different.]`;
          else if (failures >= 4) res.content += '\n[Several calls in a row have failed. Stop and work out the real cause first, then take a different approach or ask the user.]';
          this.addTool(c, call, res, ms);
          emit({ type: 'tool-end', conversationId: id, callId: call.id, ok: res.ok });
          db.log({ conversationId: id, tool: call.name, detail: title, decision: decisions.join(', ') || 'allowed by the rules', ok: res.ok, ms });
          if (same >= 6) { emit({ type: 'error', conversationId: id, message: 'Paused because the assistant was repeating the same step without progress. Give it a hint, or press Continue.' }); this.closeOpenCalls(id); return 'limit'; }
        }
      }
    }
  }

  private async stream(id: string, req: ChatRequest, signal: AbortSignal): Promise<[Message, ChatResult]> {
    const { db, emit } = this.d.services; const messageId = randomUUID(); const t0 = Date.now();
    let content = ''; let thinking = ''; let sentC = 0; let sentT = 0; let timer: NodeJS.Timeout | null = null;
    const flush = () => { timer = null; if (content.length > sentC || thinking.length > sentT) emit({ type: 'delta', conversationId: id, messageId, content: content.slice(sentC), thinking: thinking.slice(sentT) }); sentC = content.length; sentT = thinking.length; };
    const save = (p: { content: string; thinking: string; toolCalls: ToolCall[] }, meta: MessageMeta) => {
      const m = db.addMessage({ id: messageId, conversationId: id, role: 'assistant', ...p, meta: { model: req.model, durationMs: Date.now() - t0, ...meta } });
      emit({ type: 'message', message: m }); return m;
    };
    try {
      const r = await this.d.client.chat(req, signal, (c, t) => { content += c; thinking += t; timer ??= setTimeout(flush, 40); });
      if (timer) clearTimeout(timer);
      return [save({ content: r.content, thinking: r.thinking, toolCalls: r.toolCalls }, { promptTokens: r.promptTokens, outputTokens: r.outputTokens, tokensPerSecond: r.tokensPerSecond }), r];
    } catch (e) {
      if (timer) clearTimeout(timer);
      // Keep what was already written, so stopping never loses text.
      if (content.trim()) save({ content, thinking, toolCalls: [] }, signal.aborted ? { stopped: true } : { error: (e as Error).message });
      throw signal.aborted ? new Cancelled() : e;
    }
  }
}
