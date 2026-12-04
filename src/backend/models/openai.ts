import type { LoadedModel, ModelDetails, ModelInfo, Settings } from '@shared/types';
import { isLoopback } from '../services/settings';
import type { ModelBackend } from './backend';
import { callId, extractTextCalls, OllamaError, type ChatMessage, type ChatRequest, type ChatResult } from './ollama';

export const SERVER_PREFIX = 'server:';
const id = (model: string) => model.slice(SERVER_PREFIX.length);

/** Turns Hearth's messages into the format of OpenAI's chat interface, which most local servers understand. */
export function toOpenAi(messages: ChatMessage[]) {
  return messages.map((m) => {
    if (m.role === 'tool') return { role: 'tool', tool_call_id: m.tool_call_id ?? '', content: m.content };
    if (m.tool_calls?.length) return { role: m.role, content: m.content, tool_calls: m.tool_calls.map((c, i) => ({ id: c.id ?? `call_${i}`, type: 'function', function: { name: c.function.name, arguments: JSON.stringify(c.function.arguments) } })) };
    if (m.images?.length) return { role: m.role, content: [{ type: 'text', text: m.content }, ...m.images.map((x) => ({ type: 'image_url', image_url: { url: `data:image/${x.startsWith('/9j/') ? 'jpeg' : 'png'};base64,${x}` } }))] };
    return { role: m.role, content: m.content };
  });
}
async function* events(body: ReadableStream<Uint8Array>): AsyncGenerator<any> {
  const dec = new TextDecoder(); let buf = '';
  for await (const part of body as unknown as AsyncIterable<Uint8Array>) {
    buf += dec.decode(part, { stream: true });
    for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) { const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (line.startsWith('data:') && !line.endsWith('[DONE]')) yield JSON.parse(line.slice(5)); }
  }
}

/** A second model server on this computer, such as llama.cpp's llama-server or LM Studio. Hearth only uses it and never starts or changes it. */
export class OpenAiClient implements ModelBackend {
  constructor(private settings: () => Settings) {}
  get enabled() { return !!this.settings().serverUrl; }
  private async call(p: string, body?: object, signal?: AbortSignal): Promise<Response> {
    const base = this.settings().serverUrl.replace(/\/(v1)?\/?$/, ''); if (!base || !isLoopback(base)) throw new OllamaError('No local model server is set up.');
    let r: Response;
    try { r = await fetch(`${base}${p}`, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), headers: { 'content-type': 'application/json' }, redirect: 'error', signal }); } catch (e) { if (signal?.aborted) throw e; throw new OllamaError(`The model server at ${base} is not answering.`); }
    if (!r.ok) { const t = await r.text(); let m = t; try { const j = JSON.parse(t); m = j.error?.message ?? j.error ?? t; } catch { /* plain text */ } throw new OllamaError(String(m) || `The model server answered ${r.status}.`, r.status); }
    return r;
  }
  async list(): Promise<ModelInfo[]> {
    if (!this.enabled) return []; const j = await (await this.call('/v1/models', undefined, AbortSignal.timeout(2500))).json();
    return (j.data ?? []).map((m: any) => ({ name: SERVER_PREFIX + m.id, size: Number(m.meta?.size) || 0, modifiedAt: '', parameterSize: m.meta?.n_params ? `${(m.meta.n_params / 1e9).toFixed(1)}B` : '', quantization: '', family: '', digest: '' }));
  }
  async show(model: string): Promise<ModelDetails> {
    const quiet = async (p: string) => { try { return await (await this.call(p, undefined, AbortSignal.timeout(2500))).json(); } catch { return null; } };
    // llama-server describes itself at /props, LM Studio at /api/v0/models.
    const [props, studio] = await Promise.all([quiet('/props'), quiet('/api/v0/models')]); const s = studio?.data?.find?.((x: any) => x.id === id(model));
    const contextLength = Number(props?.default_generation_settings?.n_ctx ?? s?.loaded_context_length ?? s?.max_context_length) || 0; const vision = !!props?.modalities?.vision || s?.type === 'vlm';
    return { name: model, contextLength, capabilities: ['completion', 'tools', ...(vision ? ['vision'] : [])], parameterSize: '', quantization: String(s?.quantization ?? ''), architecture: String(s?.arch ?? ''), layers: 0, experts: 0, expertsUsed: 0, cachePerToken: 0, license: '' };
  }
  async loaded(): Promise<LoadedModel[]> { return []; }
  async unload() { /* the server decides itself */ }

  async chat(req: ChatRequest, signal: AbortSignal, onDelta: (content: string, thinking: string) => void): Promise<ChatResult> {
    const t0 = Date.now(); const out: ChatResult = { content: '', thinking: '', toolCalls: [], promptTokens: 0, outputTokens: 0, tokensPerSecond: 0, doneReason: '', loadMs: 0, firstTokenMs: 0, promptTokensPerSecond: 0 };
    const r = await this.call('/v1/chat/completions', { model: id(req.model), messages: toOpenAi(req.messages), stream: true, stream_options: { include_usage: true }, tools: req.tools?.length ? req.tools : undefined, temperature: req.temperature, top_p: req.topP, max_tokens: req.maxOutput, chat_template_kwargs: { enable_thinking: !!req.think } }, signal);
    const calls: { id: string; name: string; args: string }[] = [];
    for await (const j of events(r.body!)) {
      if (j.error) throw new OllamaError(String(j.error.message ?? j.error));
      const c = j.choices?.[0]; const d = c?.delta ?? {}; const think = d.reasoning_content ?? d.reasoning ?? '';
      if (d.content || think) { out.firstTokenMs ||= Date.now() - t0; out.content += d.content ?? ''; out.thinking += think; onDelta(d.content ?? '', think); }
      for (const t of d.tool_calls ?? []) { const x = (calls[t.index ?? 0] ??= { id: '', name: '', args: '' }); x.id ||= t.id ?? ''; x.name += t.function?.name ?? ''; x.args += t.function?.arguments ?? ''; }
      if (c?.finish_reason) out.doneReason = c.finish_reason;
      if (j.usage) { out.promptTokens = j.usage.prompt_tokens ?? 0; out.outputTokens = j.usage.completion_tokens ?? 0; }
      if (j.timings) { out.tokensPerSecond = j.timings.predicted_per_second ?? 0; out.promptTokensPerSecond = j.timings.prompt_per_second ?? 0; }
    }
    if (!out.doneReason) throw new OllamaError('The model stopped without finishing its answer.');
    const writing = (Date.now() - t0 - out.firstTokenMs) / 1000; if (!out.tokensPerSecond && writing > 0.05) out.tokensPerSecond = out.outputTokens / writing;
    out.toolCalls = calls.filter(Boolean).map((c) => { let args: Record<string, unknown> = {}; try { args = JSON.parse(c.args || '{}'); } catch { /* the tool reports what is missing */ } return { id: c.id || callId(), name: c.name, args }; });
    if (!out.toolCalls.length && req.tools?.length) { const x = extractTextCalls(out.content, new Set(req.tools.map((t: any) => t.function.name))); out.content = x.content; out.toolCalls = x.calls; }
    return out;
  }
}
