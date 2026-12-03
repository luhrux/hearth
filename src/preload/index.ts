import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { AppEvent } from '@shared/types';

const ask = async (channel: string, ...args: unknown[]) => {
  const r = await ipcRenderer.invoke(channel, ...args);
  if (r.error !== undefined) throw new Error(r.error);
  return r.value;
};
const bridge = {
  call: (name: string, args: unknown[]) => ask('api', name, args),
  onEvent: (fn: (e: AppEvent) => void) => { const l = (_: unknown, e: AppEvent) => fn(e); ipcRenderer.on('event', l); return () => { ipcRenderer.removeListener('event', l); }; },
  pickFolder: (title: string): Promise<string | null> => ask('pick-folder', title),
  pickFiles: (): Promise<string[]> => ask('pick-files'),
  pathOf: (f: File) => webUtils.getPathForFile(f),
  showPath: (p: string): Promise<void> => ask('show-path', p),
  openFolder: (p: string): Promise<void> => ask('open-folder', p),
  openLink: (u: string): Promise<void> => ask('open-link', u),
  copy: (t: string): Promise<void> => ask('copy', t),
  info: (): Promise<{ version: string; electron: string; dataDir: string }> => ask('info'),
};
export type Bridge = typeof bridge;
contextBridge.exposeInMainWorld('hearth', bridge);
