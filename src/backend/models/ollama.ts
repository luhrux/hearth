import type { LoadedModel, ModelDetails, ModelInfo, ModelTest, Settings, ToolCall } from '@shared/types';

export interface ChatMessage { role: string; content: string; thinking?: string; images?: string[]; tool_calls?: { id?: string; function: { name: string; arguments: Record<string, unknown> } }[]; tool_name?: string; tool_call_id?: string }
export interface ChatRequest { model: string; messages: ChatMessage[]; tools?: object[]; think?: boolean; numCtx: number; maxOutput: number; temperature: number; topP: number; keepAliveMin: number }
export interface ChatResult { content: string; thinking: string; toolCalls: ToolCall[]; promptTokens: number; outputTokens: number; tokensPerSecond: number; doneReason: string; loadMs: number; firstTokenMs: number; promptTokensPerSecond: number }

export class OllamaError extends Error { constructor(message: string, readonly status = 0) { super(message); this.name = 'OllamaError'; } }
let counter = 0;
export const callId = () => `call_${Date.now().toString(36)}${(counter++).toString(36)}`;

async function* ndjson(body: ReadableStream<Uint8Array>): AsyncGenerator<any> {
  const dec = new TextDecoder(); let buf = '';
  for await (const part of body as unknown as AsyncIterable<Uint8Array>) {
    buf += dec.decode(part, { stream: true });
    for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) { const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (line) yield JSON.parse(line); }
  }
  if (buf.trim()) yield JSON.parse(buf);
}

/** Some models print tool calls as text instead of using the proper channel. Recover them. */
export function extractTextCalls(content: string, names: Set<string>): { content: string; calls: ToolCall[] } {
  const calls: ToolCall[] = [];
  const add = (name: unknown, args: unknown) => { if (typeof name !== 'string' || !names.has(name)) return false; calls.push({ id: callId(), name, args: args && typeof args === 'object' ? (args as Record<string, unknown>) : {} }); return true; };
  let rest = content.replace(/<tool_call>\s*([\s\S]*?)\s*(?:<\/tool_call>|$)/g, (all, body: string) => {
    const fn = /<function=([\w.-]+)>([\s\S]*?)(?:<\/function>|$)/.exec(body);
    if (fn) {
      const args: Record<string, unknown> = {};
      for (const p of fn[2].matchAll(/<parameter=([\w.-]+)>\n?([\s\S]*?)\n?<\/parameter>/g)) { let v: unknown = p[2]; if (/^\s*(\[|\{|true$|false$|-?\d+$)/.test(p[2])) try { v = JSON.parse(p[2]); } catch { /* plain text */ } args[p[1]] = v; }
      return add(fn[1], args) ? '' : all;
    }
    try { const j = JSON.parse(body); return add(j.name, j.arguments ?? j.parameters) ? '' : all; } catch { return all; }
  });
  if (!calls.length) { const m = /^\s*(?:```(?:json)?\s*)?(\{[\s\S]*\})\s*(?:```)?\s*$/.exec(rest); if (m) try { const j = JSON.parse(m[1]); if (add(j.name, j.arguments ?? j.parameters)) rest = ''; } catch { /* ordinary text */ } }
  return { content: rest.trim(), calls };
}

export class OllamaClient {
  private details = new Map<string, ModelDetails>();
  constructor(private settings: () => Settings) {}
  private url(p: string) { return `${this.settings().ollamaUrl.replace(/\/$/, '')}${p}`; }
  private async call(method: string, p: string, body?: object, signal?: AbortSignal): Promise<Response> {
    let r: Response;
    try { r = await fetch(this.url(p), { method, body: body ? JSON.stringify(body) : undefined, headers: { 'content-type': 'application/json' }, signal }); } catch (e) {
      if (signal?.aborted) throw e;
      throw new OllamaError('The local AI runtime is not answering.');
    }
    if (!r.ok) { const t = await r.text(); let m = t; try { m = JSON.parse(t).error ?? t; } catch { /* plain text */ } throw new OllamaError(m || `Ollama answered ${r.status}`, r.status); }
    return r;
  }
  async version(): Promise<string | null> { try { return (await (await this.call('GET', '/api/version', undefined, AbortSignal.timeout(2500))).json()).version; } catch { return null; } }
  async list(): Promise<ModelInfo[]> {
    const j = await (await this.call('GET', '/api/tags')).json();
    return (j.models ?? []).map((m: any) => ({ name: m.name, size: m.size, modifiedAt: m.modified_at, parameterSize: m.details?.parameter_size ?? '', quantization: m.details?.quantization_level ?? '', family: m.details?.family ?? '', digest: String(m.digest ?? '') }));
  }
  async show(model: string): Promise<ModelDetails> {
    const hit = this.details.get(model); if (hit) return hit;
    const j = await (await this.call('POST', '/api/show', { model })).json();
    const info = j.model_info ?? {}; const arch = String(info['general.architecture'] ?? ''); const num = (k: string) => { const v = info[`${arch}.${k}`]; return Number(Array.isArray(v) ? Math.max(...v) : v) || 0; };
    const ctx = Object.entries(info).find(([k]) => k.endsWith('.context_length'))?.[1]; const layers = num('block_count'); const heads = num('attention.head_count') || 1; const key = num('attention.key_length') || num('embedding_length') / heads;
    const d: ModelDetails = {
      name: model, contextLength: Number(ctx) || 0, capabilities: j.capabilities ?? [], parameterSize: j.details?.parameter_size ?? '', quantization: j.details?.quantization_level ?? '', architecture: arch, layers, experts: num('expert_count'), expertsUsed: num('expert_used_count'),
      // Upper limit: models with a sliding window need less than this.
      cachePerToken: Math.round(layers * (num('attention.head_count_kv') || heads) * (key + (num('attention.value_length') || key))), license: String(j.license ?? '').slice(0, 20000),
    };
    this.details.set(model, d); return d;
  }
  async loaded(): Promise<LoadedModel[]> { const j = await (await this.call('GET', '/api/ps', undefined, AbortSignal.timeout(3000))).json(); return (j.models ?? []).map((m: any) => ({ name: m.name, size: m.size, sizeVram: m.size_vram, contextLength: m.context_length ?? 0 })); }
  async load(model: string, numCtx: number, keepAliveMin: number) { const s = this.settings(); const d = await this.show(model); const n = s.hardware.cpuOnly ? 0 : s.gpuLayers; await (await this.call('POST', '/api/generate', { model, keep_alive: `${keepAliveMin}m`, options: { num_ctx: Math.min(numCtx, d.contextLength || numCtx), ...(n >= 0 ? { num_gpu: n } : {}) } })).text(); }
  async unload(model: string) { await (await this.call('POST', '/api/generate', { model, keep_alive: 0 })).text(); }
  async remove(model: string) { await this.call('DELETE', '/api/delete', { model }); this.details.delete(model); }
  async pull(model: string, onProgress: (status: string, completed: number, total: number) => void, signal: AbortSignal) {
    const r = await this.call('POST', '/api/pull', { model, stream: true }, signal); const parts = new Map<string, [number, number]>(); let success = false;
    for await (const j of ndjson(r.body!)) {
      if (j.error) throw new OllamaError(j.error);
      if (j.digest && j.total) parts.set(j.digest, [j.completed ?? 0, j.total]);
      let c = 0; let t = 0; parts.forEach(([a, b]) => { c += a; t += b; });
      success = j.status === 'success'; onProgress(String(j.status ?? ''), c, t);
    }
    if (!success) throw new OllamaError('The download ended early. Start it again to continue where it stopped.');
    this.details.delete(model);
  }

  async chat(req: ChatRequest, signal: AbortSignal, onDelta: (content: string, thinking: string) => void): Promise<ChatResult> {
    const caps = (await this.show(req.model)).capabilities;
    const body = {
      model: req.model, messages: req.messages, stream: true, tools: caps.includes('tools') ? req.tools : undefined, think: caps.includes('thinking') ? !!req.think : undefined, keep_alive: `${req.keepAliveMin}m`,
      options: { num_ctx: req.numCtx, num_predict: req.maxOutput, temperature: req.temperature, top_p: req.topP } as Record<string, number>,
    };
    const s = this.settings(); if (s.hardware.cpuOnly) body.options.num_gpu = 0; else if (s.gpuLayers >= 0) body.options.num_gpu = s.gpuLayers;
    if (s.topK > 0) body.options.top_k = s.topK;
    const t0 = Date.now(); const r = await this.call('POST', '/api/chat', body, signal);
    const out: ChatResult = { content: '', thinking: '', toolCalls: [], promptTokens: 0, outputTokens: 0, tokensPerSecond: 0, doneReason: '', loadMs: 0, firstTokenMs: 0, promptTokensPerSecond: 0 };
    for await (const j of ndjson(r.body!)) {
      if (j.error) throw new OllamaError(j.error);
      const m = j.message ?? {};
      if (m.content || m.thinking || m.tool_calls?.length) out.firstTokenMs ||= Date.now() - t0;
      if (m.content || m.thinking) { out.content += m.content ?? ''; out.thinking += m.thinking ?? ''; onDelta(m.content ?? '', m.thinking ?? ''); }
      for (const c of m.tool_calls ?? []) { let args = c.function?.arguments ?? {}; if (typeof args === 'string') try { args = JSON.parse(args); } catch { args = {}; } out.toolCalls.push({ id: callId(), name: String(c.function?.name ?? ''), args }); }
      if (j.done) { out.promptTokens = j.prompt_eval_count ?? 0; out.outputTokens = j.eval_count ?? 0; out.tokensPerSecond = j.eval_duration ? (j.eval_count / j.eval_duration) * 1e9 : 0; out.doneReason = j.done_reason ?? 'stop'; out.loadMs = (j.load_duration ?? 0) / 1e6; out.promptTokensPerSecond = j.prompt_eval_duration ? ((j.prompt_eval_count ?? 0) / j.prompt_eval_duration) * 1e9 : 0; }
    }
    if (!out.doneReason) throw new OllamaError('The model stopped without finishing its answer.');
    if (!out.toolCalls.length && req.tools?.length) { const x = extractTextCalls(out.content, new Set(req.tools.map((t: any) => t.function.name))); out.content = x.content; out.toolCalls = x.calls; }
    return out;
  }

  /** Proves that a model really works here: it loads, answers, calls a tool correctly and holds the chosen context. */
  async test(model: string, signal: AbortSignal): Promise<ModelTest> {
    const s = this.settings(); const t: ModelTest = { ok: false, generates: false, toolCalls: false, contextOk: false, gpuPercent: 0, tokensPerSecond: 0, loadedContext: 0, sizeBytes: 0, notes: [] };
    const base = { model, numCtx: s.numCtx, maxOutput: 1500, temperature: 0.2, topP: 0.9, keepAliveMin: s.keepAliveMin, think: false };
    try {
      const d = await this.show(model);
      if (!d.capabilities.includes('tools')) t.notes.push('This model does not support tools, so it can chat but cannot do work on the computer.');
      if (d.contextLength && d.contextLength < s.numCtx) t.notes.push(`The model supports at most ${d.contextLength} tokens of context.`);
      const a = await this.chat({ ...base, messages: [{ role: 'user', content: 'Write a JavaScript function that reverses a string. Code only.' }] }, signal, () => undefined);
      t.generates = /function|=>/.test(a.content); t.tokensPerSecond = a.tokensPerSecond;
      const tools = [{ type: 'function', function: { name: 'read_file', description: 'Read a file', parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } } }, { type: 'function', function: { name: 'delete_file', description: 'Delete a file', parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } } }];
      const b = await this.chat({ ...base, tools, messages: [{ role: 'user', content: 'What does the file notes/todo.txt say?' }] }, signal, () => undefined);
      t.toolCalls = b.toolCalls[0]?.name === 'read_file' && String(b.toolCalls[0].args.path).replace(/\\/g, '/').endsWith('notes/todo.txt');
      const l = (await this.loaded()).find((x) => x.name === model || x.name === `${model}:latest`);
      if (l) { t.gpuPercent = Math.round((100 * l.sizeVram) / l.size); t.loadedContext = l.contextLength; t.sizeBytes = l.size; t.contextOk = !l.contextLength || l.contextLength >= Math.min(s.numCtx, d.contextLength || s.numCtx); }
      if (!t.generates) t.notes.push('The model did not give a usable answer.');
      if (!t.toolCalls) t.notes.push('The model did not call the right tool.');
      if (t.gpuPercent === 0) t.notes.push('The model runs on the processor only, which is slow.');
      else if (t.gpuPercent < 100) t.notes.push(`${100 - t.gpuPercent}% of the model is in normal memory because it does not fit on the graphics card.`);
    } catch (e) { if (signal.aborted) throw e; t.notes.push((e as Error).message); }
    t.ok = t.generates && t.toolCalls && t.contextOk; return t;
  }
}
