import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { AppEvent } from '@shared/types';

const ask = async (channel: string, ...args: unknown[]) => {
  const r = await ipcRenderer.invoke(channel, ...args);
  if (r.error !== undefined) throw new Error(r.error);
  return r.value;
};
const bridge = {
  platform: process.platform,
  call: (name: string, args: unknown[]) => ask('api', name, args),
  onEvent: (fn: (e: AppEvent) => void) => { const l = (_: unknown, e: AppEvent) => fn(e); ipcRenderer.on('event', l); return () => { ipcRenderer.removeListener('event', l); }; },
  pickFolder: (title: string): Promise<string | null> => ask('pick-folder', title),
  pickFiles: (): Promise<string[]> => ask('pick-files'),
  pathOf: (f: File) => webUtils.getPathForFile(f),
  showPath: (p: string): Promise<void> => ask('show-path', p),
  openFolder: (p: string): Promise<void> => ask('open-folder', p),
  openLink: (u: string): Promise<void> => ask('open-link', u),
  setChrome: (symbol: string, bg: string): Promise<void> => ask('chrome', symbol, bg),
  saveText: (name: string, text: string, kind: string): Promise<string | null> => ask('save-text', name, text, kind),
  openText: (kind: string, ext: string, large = false): Promise<string | null> => ask('open-text', kind, ext, large),
  pickAsset: (kind: 'font' | 'image'): Promise<string | null> => ask('pick-asset', kind),
  copy: (t: string): Promise<void> => ask('copy', t),
  installUpdate: (): Promise<void> => ask('install-update'),
  info: (): Promise<{ version: string; electron: string; dataDir: string }> => ask('info'),
};
export type Bridge = typeof bridge;
contextBridge.exposeInMainWorld('hearth', bridge);
