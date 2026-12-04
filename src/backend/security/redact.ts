// Removes credentials from anything that reaches the model, the logs or the database.
const MARK = '[hidden credential]';
const PATTERNS: [RegExp, string | ((...m: string[]) => string)][] = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, MARK],
  [/\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|glpat-[A-Za-z0-9_-]{18,}|sk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}|sk_live_[A-Za-z0-9]{16,}|rk_live_[A-Za-z0-9]{16,}|xox[abeoprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|ASIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{35}|npm_[A-Za-z0-9]{36}|hf_[A-Za-z0-9]{30,}|pypi-[A-Za-z0-9_-]{50,})/g, MARK],
  [/\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, MARK],
  [/(\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@"']+:)([^\s@/"']{3,})(@)/gi, (_m, a, _b, c) => `${a}${MARK}${c}`],
  [/(\bauthorization["']?\s*[:=]\s*["']?(?:bearer|basic|token)\s+)([A-Za-z0-9._~+/=-]{12,})/gi, (_m, a) => a + MARK],
  // NAME_SECRET=value as found in .env files. Code such as `password = input()` is left alone.
  [/^([ \t]*(?:export\s+|set\s+|\$env:)?[A-Z][A-Z0-9_]*(?:API_?KEY|SECRET|TOKEN|PASSWORD|PASSWD|PRIVATE_KEY|ACCESS_KEY)[A-Z0-9_]*\s*=\s*)(["']?)([^\s"'$<{(][^\r\n"']{7,})\2/gm, (_m, a, q) => `${a}${q}${MARK}${q}`],
];
export function redact(text: string): string {
  for (const [re, to] of PATTERNS) text = text.replace(re, to as string);
  return text;
}
export const hasSecret = (text: string) => redact(text) !== text;

/** Environment for child processes, without credentials the assistant has no business seeing. */
export function safeEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (/(API_?KEY|SECRET|TOKEN|PASSWORD|PASSWD|CREDENTIAL|PRIVATE_KEY|ACCESS_KEY)/i.test(k)) continue;
    if (/^(ELECTRON_|NODE_OPTIONS$|OLLAMA_|VITEST|VITE_|npm_)/i.test(k)) continue;
    env[k] = v;
  }
  // An AppImage puts its own files in front of those of the system, which would break other programs.
  const app = process.env.APPDIR;
  if (process.platform === 'linux' && app) {
    for (const k of ['PATH', 'LD_LIBRARY_PATH', 'XDG_DATA_DIRS', 'GSETTINGS_SCHEMA_DIR']) { const v = env[k]?.split(':').filter((d) => d && !d.startsWith(app)).join(':'); if (v) env[k] = v; else delete env[k]; }
    for (const k of ['APPDIR', 'APPIMAGE', 'ARGV0', 'OWD']) delete env[k];
  }
  return { ...env, ...extra };
}
