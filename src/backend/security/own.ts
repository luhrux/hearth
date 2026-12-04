import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isInside, realPath } from './paths';

/** The folder with conversations, settings and approvals. Nothing the assistant does has a reason to be in there. */
export const OWN = 'This belongs to Hearth itself. Changing it can break the app or delete conversations, so it is never allowed. Settings can only be changed by the user in the Settings of Hearth.';
export const isOwn = (p: string, dataDir: string, roots: string[]) => isInside(p, realPath(dataDir)) && !roots.some((r) => isInside(realPath(r), realPath(dataDir)) && isInside(p, realPath(r)));

const flat = (s: string) => s.toLowerCase().replace(/[\\/]+/g, '/');
/**
 * Finds Hearth's folder anywhere in a text, for example inside Python code, where it is no argument of its own.
 * "exact" names the folder, "likely" puts it together from parts.
 */
export function mentionsOwn(text: string, dataDir: string): 'exact' | 'likely' | null {
  const home = flat(os.homedir()); const roaming = flat(process.env.APPDATA ?? path.join(os.homedir(), '.config'));
  let t = flat(text).replace(/\$env:appdata|\$\{env:appdata\}|%appdata%|\$\{?xdg_config_home\}?/g, () => roaming).replace(/\$env:userprofile|%userprofile%|\$\{?home\}?|~(?=\/)/g, () => home);
  for (const own of new Set([flat(dataDir), flat(realPath(dataDir))])) {
    // Long outputs are kept in there for the assistant to read. A way back out of that folder does not count.
    t = t.split(`${own}/outputs/`).map((part, i) => (i && /^[\w-]+\.txt(?![\w./])/.test(part) ? part : i ? `${own}/${part}` : part)).join('');
    for (let i = t.indexOf(own); i >= 0; i = t.indexOf(own, i + 1)) if (!/[\w.-]/.test(t[i + own.length] ?? '')) return 'exact';
  }
  return /\bhearth\.db\b|(appdata|\.config|xdg_config_home)[^\n]{0,60}\bhearth\b(?![ \w-])/.test(t) ? 'likely' : null;
}

const SCRIPT = /\.(py|pyw|js|mjs|cjs|ts|mts|cts|tsx|jsx|ps1|psm1|bat|cmd|sh|bash|zsh|rb|pl|php|lua)$/i;
/** The script files a command names that work with Hearth's own folder. A model often writes a script first and then starts it. */
export function ownScripts(words: string[], cwd: string, dataDir: string): string[] {
  return [...new Set(words)].filter((w) => {
    if (!SCRIPT.test(w) || w.length > 400) return false;
    try { const f = path.resolve(cwd, w); const st = fs.statSync(f); return st.isFile() && st.size < 2 * 1048576 && mentionsOwn(fs.readFileSync(f, 'utf8'), dataDir) !== null; } catch { return false; }
  });
}
