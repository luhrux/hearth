import { spawn, type SpawnOptions } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { app } from 'electron';
import type { UpdateWay } from '@shared/types';
import { safeEnv } from '../backend/security/redact';

/** How this copy of Hearth can be replaced. Packages of a Linux distribution and portable copies are left to the user. */
export function updateWay(): UpdateWay {
  if (!app.isPackaged) return 'manual';
  if (process.platform === 'win32') return fs.existsSync(path.join(path.dirname(app.getPath('exe')), 'Uninstall Hearth.exe')) ? 'installer' : 'manual';
  return process.platform === 'linux' && process.env.APPIMAGE ? 'appimage' : 'manual';
}

const start = (exe: string, args: string[], options: SpawnOptions) => new Promise<void>((ok, no) => { const c = spawn(exe, args, { detached: true, stdio: 'ignore', ...options }); c.once('error', no); c.once('spawn', () => { c.unref(); ok(); }); });

/** Starts $3 once the process $1 is gone and, when it is given, the folder $2 too. After 20 seconds it starts in any case. */
const AFTERWARDS = 'i=0; while [ $i -lt 100 ] && { kill -0 "$1" 2>/dev/null || { [ -n "$2" ] && [ -e "$2" ]; }; }; do sleep 0.2; i=$((i+1)); done; exec "$3"';

/** Puts the new version in place and starts it. The caller closes this one right afterwards. */
export async function install(way: UpdateWay, file: string) {
  if (way === 'installer') {
    // /D has to be the last one and takes the rest of the line as it is, so the copy that is running is the one that is replaced.
    return start(file, ['--updated', '/S', '--force-run', `/D=${path.dirname(app.getPath('exe'))}`], { windowsVerbatimArguments: true });
  }
  if (way !== 'appimage') throw new Error('This copy of Hearth cannot replace itself.');
  const old = process.env.APPIMAGE!; const next = `${old}.new`;
  try { fs.copyFileSync(file, next); fs.chmodSync(next, fs.statSync(old).mode | 0o100); fs.renameSync(next, old); } catch (e) { fs.rmSync(next, { force: true }); throw new Error(`Hearth cannot replace ${old}: ${(e as Error).message}`); }
  // Without FUSE an AppImage unpacks itself to a folder that is named after its path, so both versions would share it. The old one removes it when it ends.
  const dir = process.env.APPDIR ?? ''; await start('/bin/sh', ['-c', AFTERWARDS, 'sh', String(process.pid), path.basename(dir).startsWith('appimage_extracted_') ? dir : '', old], { env: safeEnv(), cwd: os.homedir() });
}
