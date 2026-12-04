import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { app } from 'electron';

/** The line of a .desktop file that starts a program. Quotes, backslashes, dollar signs, backticks and percent signs have a meaning there. */
export const execLine = (exe: string) => `"${exe.replace(/(["\\`$])/g, '\\$1').replace(/\\/g, '\\\\').replace(/%/g, '%%')}"`;

/** Starts Hearth together with the desktop, or stops doing so. */
export function openAtLogin(on: boolean) {
  if (process.platform !== 'linux') return app.setLoginItemSettings({ openAtLogin: on });
  const file = path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'autostart', 'hearth.desktop');
  if (!on) return fs.rmSync(file, { force: true });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `[Desktop Entry]\nType=Application\nName=Hearth\nExec=${execLine(process.env.APPIMAGE || app.getPath('exe'))}\nTerminal=false\n`);
}
