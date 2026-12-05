import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Settings, ToolRule } from '@shared/types';
import type { Database } from '../database/db';
import { ollamaIn } from '../platform/os';

export const DEFAULT_MODEL = 'qwen3.6:35b-a3b-coding';
export const defaults = (dataDir: string): Settings => ({
  setupDone: false, model: DEFAULT_MODEL, numCtx: 32768, temperature: 0.6, topP: 0.95, maxOutput: 8192, thinking: true,
  contextBudget: 0.85, maxSteps: 80, maxMinutes: 60, commandTimeoutSec: 180, mode: 'auto', internet: true, browserVisible: false,
  workspaceRoot: path.join(os.homedir(), 'Documents', 'Hearth'), extraFolders: [], instructions: '', memoryEnabled: true, userName: '',
  ollamaUrl: 'http://127.0.0.1:11500', ollamaExe: ollamaIn(path.join(dataDir, 'runtime', 'ollama')), modelsDir: path.join(dataDir, 'models'),
  browsersDir: path.join(dataDir, 'runtime', 'browsers'), keepAliveMin: 10,
  serverUrl: '', topK: 0, hardware: { gpuMemoryGb: 0, ramGb: 0, cpuOnly: false }, integratedGpu: false, gpuLayers: -1, spreadGpus: false,
  toolRules: {}, shortcuts: {}, startWith: 'new', notifyDone: true, hiddenIdeas: [], supportButton: true, openAtLogin: false, preloadModel: false, checkUpdates: true,
  imageUrl: '', imageApi: 'openai', imageModel: '', speechUrl: '', speechModel: '', voice: '', voiceRate: 1,
});

/** Settings from, in rising priority: defaults, environment.json written by the install scripts, and the database. */
export class SettingsStore {
  private current: Settings;
  /** Settings that were damaged or not allowed when the app started, and went back to their standard value. */
  readonly repaired: string[] = [];
  constructor(private db: Database, readonly dataDir: string) {
    let fromScripts: Partial<Settings> = {};
    try { fromScripts = JSON.parse(fs.readFileSync(path.join(dataDir, 'environment.json'), 'utf8')); } catch { /* optional file */ }
    const base = defaults(dataDir);
    this.current = base;
    // Another program may have written to these places, so every value is checked again like one that was typed in.
    for (const source of [Object.fromEntries(Object.entries(fromScripts ?? {}).filter(([, v]) => v)), db.readSettings()]) for (const [k, v] of Object.entries(source)) {
      if (!(k in base)) continue; let good: Partial<Settings> = {};
      try { good = this.clean({ [k]: v }); } catch { /* not allowed */ }
      if (k in good) this.current = { ...this.current, ...good }; else this.repaired.push(k);
    }
  }
  get(): Settings { return this.current; }
  private clean(patch: Partial<Settings>): Partial<Settings> {
    const base = defaults(this.dataDir);
    const clean = Object.fromEntries(Object.entries(patch).filter(([k, v]) => k in base && typeof v === typeof (base as any)[k])) as Partial<Settings>;
    const clamp = (k: 'numCtx' | 'maxSteps' | 'maxMinutes' | 'commandTimeoutSec' | 'temperature' | 'topP' | 'maxOutput' | 'contextBudget' | 'keepAliveMin' | 'topK' | 'gpuLayers', lo: number, hi: number) => { if (clean[k] !== undefined) clean[k] = Math.min(hi, Math.max(lo, Number.isFinite(clean[k]) ? Number(clean[k]) : lo)); };
    clamp('numCtx', 8192, 262144); clamp('maxSteps', 1, 500); clamp('maxMinutes', 1, 1440); clamp('commandTimeoutSec', 5, 3600); clamp('temperature', 0, 2); clamp('topP', 0.05, 1); clamp('maxOutput', 512, 32768); clamp('contextBudget', 0.4, 0.95); clamp('keepAliveMin', 0, 240); clamp('topK', 0, 1000); clamp('gpuLayers', -1, 999);
    if (clean.hardware) { const h = clean.hardware; const gb = (v: unknown, max: number) => Math.min(max, Math.max(0, Number(v) || 0)); clean.hardware = { gpuMemoryGb: gb(h.gpuMemoryGb, 1024), ramGb: gb(h.ramGb, 8192), cpuOnly: h.cpuOnly === true }; }
    if (clean.toolRules) clean.toolRules = cleanRules(clean.toolRules);
    if (clean.shortcuts) clean.shortcuts = Object.fromEntries(Object.entries(clean.shortcuts).filter(([k, v]) => /^[\w-]{1,40}$/.test(k) && typeof v === 'string' && v.length < 40).slice(0, 100));
    if (clean.hiddenIdeas) clean.hiddenIdeas = Array.isArray(clean.hiddenIdeas) ? [...new Set(clean.hiddenIdeas.filter((x) => typeof x === 'string' && x.length < 60))].slice(0, 50) : [];
    if (clean.startWith && !['new', 'last'].includes(clean.startWith)) delete clean.startWith;
    if (clean.mode && !['ask', 'auto', 'full', 'readonly'].includes(clean.mode)) delete clean.mode;
    if (clean.extraFolders && !(Array.isArray(clean.extraFolders) && clean.extraFolders.every((x) => typeof x === 'string'))) delete clean.extraFolders;
    if (clean.serverUrl) { clean.serverUrl = clean.serverUrl.trim(); if (!isLoopback(clean.serverUrl)) throw new Error('The model server must be on this computer (127.0.0.1 or localhost).'); }
    for (const k of ['imageUrl', 'speechUrl'] as const) if (clean[k]) { clean[k] = clean[k].trim(); if (!isLoopback(clean[k])) throw new Error('Pictures and speech only use programs on this computer (127.0.0.1 or localhost).'); }
    if (clean.imageApi && !['openai', 'webui'].includes(clean.imageApi)) delete clean.imageApi;
    if (clean.voiceRate !== undefined) clean.voiceRate = Math.min(2, Math.max(0.5, Number(clean.voiceRate) || 1));
    if (clean.ollamaUrl && !isLoopback(clean.ollamaUrl)) throw new Error('The Ollama address must be on this computer (127.0.0.1 or localhost).');
    return clean;
  }
  update(patch: Partial<Settings>): Settings {
    const clean = this.clean(patch); this.db.writeSettings(clean);
    this.current = { ...this.current, ...clean };
    return this.current;
  }
}
export const cleanRules = (v: unknown): Record<string, ToolRule> => Object.fromEntries(Object.entries(v && typeof v === 'object' ? v : {}).filter(([k, x]) => /^[\w-]{1,80}$/.test(k) && (x === 'ask' || x === 'off')).slice(0, 500));
export function isLoopback(url: string) { try { return ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname); } catch { return false; } }
