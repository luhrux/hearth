import os from 'node:os';
import path from 'node:path';
import type { PermissionMode, Risk } from '@shared/types';
import { fold } from '../platform/os';
import { isOwn, mentionsOwn, OWN, ownScripts } from './own';
import { expand, isInside, isSensitive, realPath } from './paths';

// What the rules for PowerShell (commands.ts) and those for Bash (posix.ts) have in common.

export interface CommandFacts {
  errors: string[];
  commands: { name: string; args: string[]; dynamic: boolean; /** Text that is fed into the program, if it is written in the command. */ stdin?: string }[];
  /** Static calls such as "IO.File::Delete" and instance calls such as ".Kill". */
  members: string[];
  redirects: string[];
  strings: string[];
}
export interface Verdict { risk: Risk; reasons: string[]; rule: string | null }

export interface CommandContext { workspace: string; roots: string[]; mode: PermissionMode; internet: boolean; created: Set<string>; downloads: Set<string>; /** The folder with Hearth's own data. */ dataDir?: string }

export const set = (s: string) => new Set(s.toLowerCase().split(/\s+/));

export const base = (n: string) => path.win32.basename(n).toLowerCase().replace(/\.(exe|cmd|bat|ps1)$/i, '');

export const READ_SUB: Record<string, RegExp> = {
  git: /^(status|log|diff|show|branch(\s+(-a|-v|-vv|--list|-r))*$|remote(\s+-v)?$|rev-parse|ls-files|describe|blame|shortlog|config\s+(--get|--list|-l)|tag(\s+-l)?$|stash\s+list|--version)/i,
  npm: /^(ls|list|view|outdated|-v|--version|root|prefix|config\s+get)/i, node: /^(-v|--version)$/i, python: /^(-V|--version)$/i, py: /^(-V|--version|-0p?)$/i, pip: /^(list|show|freeze|--version|-V)/i, cargo: /^(--version|-V|tree|metadata)/i,
  rustc: /^(--version|-V)/i, dotnet: /^(--version|--info|--list-sdks|--list-runtimes)/i, winget: /^(list|search|show|--version)/i, gh: /^(--version|auth status|repo view|pr (list|view|status|diff|checks)|issue (list|view|status)|run (list|view))/i, go: /^(version|env$|list)/i,
};
// Tools whose normal job is to change files inside the folder they run in.
export const DEV = set(`npm npx pnpm yarn bun node deno tsc tsx vite eslint prettier jest vitest mocha webpack rollup esbuild electron electron-builder electron-vite next nuxt astro
  python python3 py pip pip3 uv poetry pytest ruff black mypy flask uvicorn django-admin pyinstaller pipenv virtualenv cargo rustc rustfmt clippy-driver go gofmt java javac mvn gradle gradlew dotnet msbuild csc gcc g++ clang clang++ cl cmake make ninja ctest
  git sqlite3 php composer ruby gem bundle rake lua love godot ffmpeg ffprobe magick tar 7z docker-compose pandoc typst`);

export const INLINE_RISK = /\b(rmtree|rmSync|unlinkSync|unlink|rmdir|os\.remove|removedirs|shutil\.move|child_process|subprocess|os\.system|winreg|ctypes|execSync|spawnSync|eval\(|exec\()/;

export type Add = (risk: Risk, reason: string, rule?: string | null) => void;
/** Keeps commands away from Hearth's own data and its running programs. */
export function own(raw: string, f: CommandFacts, ctx: CommandContext, add: Add) {
  const words = [...f.strings, ...f.redirects, ...f.commands.flatMap((c) => [c.name, ...c.args])].map((s) => s.replace(/^["']|["']$/g, '')).filter((s) => s && s.length < 400);
  if (f.commands.some((c) => /^(stop-process|kill|spps|taskkill|pkill|killall)$/i.test(base(c.name)) && /\b(hearth|ollama)\b/i.test(c.args.join(' ')))) add('danger', 'It stops Hearth or the program that runs the AI models.');
  if (!ctx.dataDir) return; const { dataDir } = ctx;
  if (mentionsOwn(raw, dataDir) === 'exact' || words.some((w) => !/[\n*?|<>"]/.test(w) && isOwn(realPath(path.resolve(ctx.workspace, expand(w))), dataDir, ctx.roots))) add('blocked', OWN);
  else if (mentionsOwn(raw, dataDir)) add('danger', "It seems to use Hearth's own data. That can break the app or delete your conversations.");
  for (const s of ownScripts(words, ctx.workspace, dataDir)) add('danger', `The script ${s} works with Hearth's own data. That can break the app or delete your conversations.`);
}

/** Rules for developer tools that exist on every system. */
export function devRules(raw: string, c: CommandFacts['commands'][number], tool: string, ctx: CommandContext, add: Add, name = tool) {
    const args = c.args.join(' '); const bare = base(c.name); const has = (re: RegExp) => re.test(args);
    if (tool === 'git') {
      if (has(/^(-C\s+\S+\s+)?(reset\s+.*--hard|clean\b|checkout\s+(.*\s)?(--|\.)(\s|$)|restore\b|stash\s+(drop|clear)|branch\s+.*-D|push\s+.*(--force|-f\b|--delete|--mirror)|filter-branch|reflog\s+expire|gc\s+.*--prune|update-ref|rebase)/)) add('danger', 'This git command can discard work.');
      else if (has(/^push\b/)) add('danger', 'It uploads your code to a remote server.');
      else if (has(/^config\s+.*--(global|system)/)) add('ask', 'It changes your git settings for every project.', 'cmd:git config');
    }
    if (tool === 'git' && has(/(^|\s)(-c|--config-env|--exec-path)[\s=]\S*(pager|editor|command|alias|fsmonitor|hookspath|credential|external|textconv|exec)/i)) add('ask', 'It makes git start another program.');
    if (bare === 'gh' && !READ_SUB.gh.test(args)) add('danger', 'It acts on your GitHub account.');
    if (/^(npm|pnpm|yarn|cargo|twine|poetry|gem|dotnet)$/.test(tool) && has(/\b(publish|upload|deploy|login|adduser|token|unpublish)\b/) && !has(/^(run|test|exec)\b/)) add('danger', 'It publishes something or uses an account.');
    if (/^(npm|pnpm|yarn|bun)$/.test(tool) && has(/(^|\s)(-g|--global)(\s|$)|\bglobal\b/)) add('ask', 'It installs a package for the whole computer, not just this project.', 'cmd:npm -g');
    if ((/^pip3?$/.test(tool) || (/^(python3?|py)$/.test(tool) && has(/-m\s+pip\b/))) && has(/\b(un)?install\b/) && !/(^|[\\/])(\.?venv|env)[\\/]/i.test(c.name) && !/activate/i.test(raw)) add('ask', "It changes the computer's shared Python packages instead of a project environment.", 'cmd:pip install');
    if (/^(node|deno|bun|python3?|py|ruby|php|perl|lua)$/.test(tool) && has(/(^|\s)(-e|-c|-p|--eval|--print|-r)(\s|$)/) && INLINE_RISK.test(args)) add('ask', 'Its inline code deletes files or starts other programs.');
    if (/^(invoke-webrequest|invoke-restmethod)$/.test(name) || /^(curl|wget)$/.test(bare)) {
      if (!ctx.internet && !has(/https?:\/\/(localhost|127\.0\.0\.1)/i)) add('blocked', 'Internet access is switched off in Settings.');
      if (has(/-(method\s+["']?(post|put|patch|delete)|body|infile|form)\b/i) || has(/(^|\s)(-d|--data\S*|-F|--form\S*|-T|--upload-file|-X\s*(POST|PUT|PATCH|DELETE))(\s|$|@)/)) { if (!has(/https?:\/\/(localhost|127\.0\.0\.1)/i)) add('danger', 'It sends data to another computer on the internet.'); }
    }
}

interface Judged { f: CommandFacts; ctx: CommandContext; found: { risk: Risk; reason: string; rule: string | null }[]; add: Add; readOnly: boolean; mentioned: string[]; looksLikePath: (s: string) => boolean; inRoots: (p: string) => boolean }
/** Looks at every place a command mentions and puts all findings together. */
export function verdict({ f, ctx, found, add, readOnly, mentioned, looksLikePath, inRoots }: Judged): Verdict {
  for (const s of mentioned) {
    if (/^https?:/i.test(s)) continue;
    if (isSensitive(expand(s)) || isSensitive(`/${s}`)) add('danger', `It touches a file that usually holds credentials: ${s}`);
    else if (looksLikePath(s) && !/^\$env:(path|node_env|temp|tmp)$/i.test(s) && !inRoots(s) && !isInside(realPath(expand(s)), os.tmpdir())) {
      const dir = path.resolve(ctx.workspace, expand(s));
      add('ask', `It uses a location outside the workspace: ${s}`, `${readOnly ? 'cmdread' : 'cmdpath'}:${fold(dir)}`);
    }
  }

  if (ctx.mode === 'readonly' && !readOnly) return { risk: 'blocked', reasons: ['Read-only mode is on, and this command may change something.'], rule: null };
  if (ctx.mode === 'ask' && !readOnly && !found.length) add('ask', 'You chose to be asked before every change.', `cmd:${f.commands.map((c) => base(c.name)).join('+')}`);
  const order: Risk[] = ['safe', 'ask', 'danger', 'blocked'];
  const risk = found.reduce<Risk>((r, x) => (order.indexOf(x.risk) > order.indexOf(r) ? x.risk : r), 'safe');
  // One reusable rule only makes sense when there is exactly one thing to approve.
  return { risk, reasons: found.map((x) => x.reason), rule: risk === 'ask' && found.length === 1 ? found[0].rule : null };
}
