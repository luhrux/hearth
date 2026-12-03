import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Settings } from '@shared/types';
import type { Database } from '../database/db';

export const DEFAULT_MODEL = 'qwen3.6:35b-a3b-coding';
export const defaults = (dataDir: string): Settings => ({
  setupDone: false, model: DEFAULT_MODEL, numCtx: 32768, temperature: 0.6, topP: 0.95, maxOutput: 8192, thinking: true,
  contextBudget: 0.85, maxSteps: 80, maxMinutes: 60, commandTimeoutSec: 180, mode: 'auto', internet: true, browserVisible: false,
  workspaceRoot: path.join(os.homedir(), 'Documents', 'Hearth'), extraFolders: [], instructions: '', memoryEnabled: true, userName: '',
  ollamaUrl: 'http://127.0.0.1:11500', ollamaExe: path.join(dataDir, 'runtime', 'ollama', 'ollama.exe'), modelsDir: path.join(dataDir, 'models'),
  browsersDir: path.join(dataDir, 'runtime', 'browsers'), keepAliveMin: 10,
});

/** Settings from, in rising priority: defaults, environment.json written by the install scripts, and the database. */
export class SettingsStore {
  private current: Settings;
  constructor(private db: Database, readonly dataDir: string) {
    let fromScripts: Partial<Settings> = {};
    try { fromScripts = JSON.parse(fs.readFileSync(path.join(dataDir, 'environment.json'), 'utf8')); } catch { /* optional file */ }
    const base = defaults(dataDir);
    const known = Object.fromEntries(Object.entries(fromScripts).filter(([k, v]) => k in base && v));
    this.current = { ...base, ...known, ...db.readSettings() };
  }
  get(): Settings { return this.current; }
  update(patch: Partial<Settings>): Settings {
    const base = defaults(this.dataDir);
    const clean = Object.fromEntries(Object.entries(patch).filter(([k, v]) => k in base && typeof v === typeof (base as any)[k])) as Partial<Settings>;
    const clamp = (k: 'numCtx' | 'maxSteps' | 'maxMinutes' | 'commandTimeoutSec' | 'temperature' | 'topP' | 'maxOutput' | 'contextBudget' | 'keepAliveMin', lo: number, hi: number) => { if (clean[k] !== undefined) clean[k] = Math.min(hi, Math.max(lo, Number(clean[k]) || lo)); };
    clamp('numCtx', 8192, 262144); clamp('maxSteps', 1, 500); clamp('maxMinutes', 1, 1440); clamp('commandTimeoutSec', 5, 3600); clamp('temperature', 0, 2); clamp('topP', 0.05, 1); clamp('maxOutput', 512, 32768); clamp('contextBudget', 0.4, 0.95); clamp('keepAliveMin', 0, 240);
    if (clean.ollamaUrl && !isLoopback(clean.ollamaUrl)) throw new Error('The Ollama address must be on this computer (127.0.0.1 or localhost).');
    this.db.writeSettings(clean);
    this.current = { ...this.current, ...clean };
    return this.current;
  }
}
export function isLoopback(url: string) { try { return ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname); } catch { return false; } }
