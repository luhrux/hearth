import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const win = process.env.SystemRoot ?? 'C:\\Windows';
const SYSTEM_DIRS = [win, process.env.ProgramFiles ?? 'C:\\Program Files', process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', process.env.ProgramData ?? 'C:\\ProgramData'];
const SENSITIVE = [
  /[\\/]\.(ssh|aws|azure|gnupg|kube|docker)([\\/]|$)/i, /[\\/](\.npmrc|\.pypirc|\.netrc|_netrc|\.git-credentials|id_(rsa|dsa|ecdsa|ed25519)|credentials(\.json)?|\.env(\.(?!example|sample|template)[\w.-]+)?)$/i,
  /\.(pem|key|pfx|p12|kdbx|ppk|jks|keystore)$/i, /[\\/](Login Data|Cookies|key4\.db|logins\.json|cookies\.sqlite|Web Data|Local State)$/i,
  /[\\/]Microsoft[\\/](Credentials|Protect|Vault)([\\/]|$)/i, /[\\/](Google[\\/]Chrome|Mozilla[\\/]Firefox|Microsoft[\\/]Edge|BraveSoftware)[\\/]/i, /[\\/](wallet\.dat|Exodus|Ledger Live|Electrum)([\\/]|$)/i, /[\\/]config[\\/](SAM|SYSTEM|SECURITY)$/i,
];

export const isInside = (child: string, parent: string) => {
  const rel = path.relative(parent.toLowerCase(), child.toLowerCase());
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};
export const isSensitive = (p: string) => SENSITIVE.some((re) => re.test(p));
export const isSystemPath = (p: string) => SYSTEM_DIRS.some((d) => isInside(p, d)) || path.parse(p).root.toLowerCase() === p.toLowerCase();

export function expand(p: string): string {
  return p.trim().replace(/^["']|["']$/g, '').replace(/^~(?=$|[\\/])/, () => os.homedir())
    .replace(/%([^%]+)%/g, (m, n) => process.env[n] ?? m)
    .replace(/\$env:(\w+)/gi, (m, n) => process.env[n] ?? m).replace(/\$(?:HOME|\{HOME\})/gi, () => os.homedir());
}

/** The true location of a path. Links and junctions are followed, so a link inside the workspace cannot lead out of it unnoticed. */
export function realPath(p: string): string {
  let head = path.resolve(p); const tail: string[] = [];
  for (;;) {
    try { return path.join(fs.realpathSync.native(head), ...tail); } catch {
      const up = path.dirname(head);
      if (up === head) return path.resolve(p);
      tail.unshift(path.basename(head)); head = up;
    }
  }
}

export function resolvePath(input: unknown, workspace: string): string {
  if (typeof input !== 'string' || !input.trim()) throw new Error('A file path is required.');
  if (input.includes('\0')) throw new Error('The path contains an invalid character.');
  const p = expand(input);
  if (/^[\\/]{2}/.test(p)) throw new Error('Network and device paths are not allowed.');
  const full = path.resolve(workspace, p);
  if (full.slice(2).includes(':')) throw new Error('A path may not contain a colon after the drive letter.');
  if (full.split(/[\\/]/).some((s) => /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(s))) throw new Error('The path uses a name reserved by Windows.');
  return realPath(full);
}
