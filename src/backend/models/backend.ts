import type { LoadedModel, ModelDetails, ModelInfo } from '@shared/types';
import { OllamaClient, type ChatRequest, type ChatResult } from './ollama';
import { OpenAiClient, SERVER_PREFIX } from './openai';

/** What a program that runs models has to offer. Ollama also installs models, others only run what they already have. */
export interface ModelBackend {
  list(): Promise<ModelInfo[]>;
  show(model: string): Promise<ModelDetails>;
  loaded(): Promise<LoadedModel[]>;
  unload(model: string): Promise<void>;
  chat(req: ChatRequest, signal: AbortSignal, onDelta: (content: string, thinking: string) => void): Promise<ChatResult>;
}

/** Sends every request to the program the model belongs to. Models of a second local server have names that start with "server:". */
export class ModelHub implements ModelBackend {
  constructor(readonly ollama: OllamaClient, readonly server: OpenAiClient) {}
  private of(model: string): ModelBackend { return model.startsWith(SERVER_PREFIX) ? this.server : this.ollama; }
  isServer(model: string) { return model.startsWith(SERVER_PREFIX); }
  async list() {
    const [a, b] = await Promise.all([this.ollama.version().then((v) => (v ? this.ollama.list() : [])), this.server.list().catch(() => [])]); return [...a, ...b];
  }
  show(model: string) { return this.of(model).show(model); }
  loaded() { return this.ollama.loaded(); }
  unload(model: string) { return this.of(model).unload(model); }
  chat(req: ChatRequest, signal: AbortSignal, onDelta: (content: string, thinking: string) => void) { return this.of(req.model).chat(req, signal, onDelta); }
}
