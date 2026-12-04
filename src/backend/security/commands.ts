import { spawn, type ChildProcess } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import type { PermissionMode, Risk } from '@shared/types';
import { isOwn, mentionsOwn, OWN, ownScripts } from './own';
import { expand, isInside, isSensitive, realPath } from './paths';

export interface CommandFacts {
  errors: string[];
  commands: { name: string; args: string[]; dynamic: boolean }[];
  /** Static calls such as "IO.File::Delete" and instance calls such as ".Kill". */
  members: string[];
  redirects: string[];
  strings: string[];
}
export interface Verdict { risk: Risk; reasons: string[]; rule: string | null }

// Parses with PowerShell's own parser. Commands are never executed here: each arrives as base64 data on one line of stdin,
// and one line of JSON goes back. The helper stays open because starting PowerShell takes about a second.
const PARSER = String.raw`
$ErrorActionPreference='Stop'
$out=New-Object IO.StreamWriter([Console]::OpenStandardOutput(),(New-Object Text.UTF8Encoding($false)))
$out.AutoFlush=$true
$in=New-Object IO.StreamReader([Console]::OpenStandardInput(),[Text.Encoding]::ASCII)
$N='System.Management.Automation.Language.'
while($null -ne ($line=$in.ReadLine())){
 try{
  $src=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($line));$tok=$null;$err=$null
  $ast=[Management.Automation.Language.Parser]::ParseInput($src,[ref]$tok,[ref]$err)
  $cmds=New-Object Collections.ArrayList;$mem=New-Object Collections.ArrayList;$red=New-Object Collections.ArrayList;$str=New-Object Collections.ArrayList
  foreach($n in $ast.FindAll({$true},$true)){
   $t=$n.GetType().Name
   if($t -eq 'CommandAst'){
    $name=$n.GetCommandName()
    $rest=@($n.CommandElements|Select-Object -Skip 1|ForEach-Object{ if($_ -is [Management.Automation.Language.StringConstantExpressionAst]){$_.Value}else{$_.Extent.Text} })
    [void]$cmds.Add(@{name=$(if($name){$name}else{$n.CommandElements[0].Extent.Text});args=$rest;dynamic=(-not $name)})
   }elseif($n -is [Management.Automation.Language.InvokeMemberExpressionAst]){
    if($n.Static){[void]$mem.Add($n.Expression.Extent.Text.Trim('[',']')+'::'+$n.Member.Extent.Text)}else{[void]$mem.Add('.'+$n.Member.Extent.Text)}
   }elseif($t -eq 'FileRedirectionAst'){[void]$red.Add($n.Location.Extent.Text)}
   elseif($t -eq 'StringConstantExpressionAst' -or $t -eq 'ExpandableStringExpressionAst'){[void]$str.Add([string]$n.Value)}
  }
  $r=@{errors=@($err|ForEach-Object{$_.Message});commands=$cmds.ToArray();members=$mem.ToArray();redirects=$red.ToArray();strings=$str.ToArray()}|ConvertTo-Json -Depth 5 -Compress
 }catch{ $r=@{failed=$_.Exception.Message}|ConvertTo-Json -Compress }
 $out.WriteLine($r)
}
`;
export const POWERSHELL = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');

interface Helper { child: ChildProcess; buffer: string; waiting: { resolve: (line: string) => void; reject: (e: Error) => void }[] }
let helper: Helper | null = null;
function getHelper(): Helper {
  if (helper) return helper;
  const child = spawn(POWERSHELL, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(PARSER, 'utf16le').toString('base64')], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
  const h: Helper = { child, buffer: '', waiting: [] };
  const end = () => { if (helper === h) helper = null; h.waiting.splice(0).forEach((w) => w.reject(new Error('The command checker stopped.'))); };
  child.stdout!.setEncoding('utf8').on('data', (d) => { h.buffer += d; for (let i = h.buffer.indexOf('\n'); i >= 0; i = h.buffer.indexOf('\n')) { const line = h.buffer.slice(0, i); h.buffer = h.buffer.slice(i + 1); h.waiting.shift()?.resolve(line); } });
  child.on('error', end); child.on('close', end); child.stdin!.on('error', () => undefined);
  // The helper must never keep the app alive. It ends by itself when its input closes.
  child.unref(); for (const s of [child.stdin, child.stdout]) (s as unknown as { unref?: () => void }).unref?.();
  return (helper = h);
}
export function stopCommandChecker() { helper?.child.kill(); helper = null; }

/** A command that cannot be checked is never run, so every failure here is an error for the caller. */
export async function parseCommand(command: string): Promise<CommandFacts> {
  const h = getHelper(); let timer: NodeJS.Timeout | undefined;
  const line = await new Promise<string>((resolve, reject) => {
    h.waiting.push({ resolve, reject });
    timer = setTimeout(() => { h.child.kill(); reject(new Error('The command could not be checked in time.')); }, 30000);
    h.child.stdin!.write(`${Buffer.from(command, 'utf8').toString('base64')}\n`);
  }).finally(() => clearTimeout(timer));
  const j = JSON.parse(line); if (j.failed) throw new Error(`The command could not be checked: ${j.failed}`);
  const arr = (v: unknown) => (Array.isArray(v) ? v : v == null ? [] : [v]);
  return { errors: arr(j.errors), members: arr(j.members).map(String), redirects: arr(j.redirects).map(String), strings: arr(j.strings).map(String), commands: arr(j.commands).map((c: any) => ({ name: String(c.name), args: arr(c.args).map(String), dynamic: !!c.dynamic })) };
}

/** Windows PowerShell 5.1 has no &&. Models use it constantly, so `a && b` becomes `a; if ($?) { b }`. */
export function translateChains(command: string): string {
  const parts: string[] = []; let cur = ''; let quote = ''; let depth = 0;
  for (let i = 0; i < command.length; i++) {
    const ch = command[i];
    if (quote) { cur += ch; if (ch === '`' && quote === '"') cur += command[++i] ?? ''; else if (ch === quote) quote = ''; continue; }
    if (ch === '"' || ch === "'") quote = ch;
    if ('({['.includes(ch)) depth++; else if (')}]'.includes(ch)) depth--;
    if (depth === 0 && ch === '&' && command[i + 1] === '&') { parts.push(cur.trim()); cur = ''; i++; continue; }
    cur += ch;
  }
  if (!parts.length || quote) return command;
  parts.push(cur.trim());
  return parts.reduceRight((rest, part) => (rest ? `${part}; if ($?) { ${rest} }` : part), '');
}

const set = (s: string) => new Set(s.toLowerCase().split(/\s+/));
const ALIASES: Record<string, string> = Object.fromEntries(Object.entries({
  'remove-item': 'rm del erase rd ri rmdir', 'get-childitem': 'ls dir gci', 'get-content': 'cat gc type', 'set-content': 'sc', 'copy-item': 'cp copy cpi', 'move-item': 'mv move mi', 'rename-item': 'ren rni',
  'new-item': 'ni md mkdir', 'set-location': 'cd chdir sl', 'push-location': 'pushd', 'pop-location': 'popd', 'invoke-expression': 'iex', 'invoke-webrequest': 'iwr wget curl', 'invoke-restmethod': 'irm', 'start-process': 'start saps', 'stop-process': 'kill spps',
  'write-output': 'echo write', 'get-process': 'ps gps', 'foreach-object': '% foreach', 'where-object': '? where', 'select-object': 'select', 'select-string': 'sls', 'sort-object': 'sort', 'set-itemproperty': 'sp', 'remove-itemproperty': 'rp', 'get-location': 'pwd gl',
  'clear-content': 'clc', 'measure-object': 'measure', 'format-table': 'ft', 'format-list': 'fl', 'start-job': 'sajb', 'set-variable': 'sv', 'tee-object': 'tee', 'get-command': 'gcm', 'get-item': 'gi', 'invoke-item': 'ii',
}).flatMap(([full, short]) => short.split(' ').map((a) => [a, full])));

const READ = set(`get-childitem get-content get-item get-itemproperty get-location get-process get-service get-command get-help get-date get-filehash get-ciminstance get-wmiobject get-computerinfo get-psdrive get-volume get-nettcpconnection get-history get-member get-variable get-random get-alias get-host get-acl
  select-object select-string where-object sort-object measure-object group-object format-table format-list format-wide out-string out-null out-host compare-object test-path test-connection test-netconnection resolve-path join-path split-path convertto-json convertfrom-json convertto-csv convertfrom-csv convertto-html import-csv
  write-output write-host write-error write-warning write-verbose set-location push-location pop-location start-sleep foreach-object where.exe whoami hostname tree findstr find more systeminfo tasklist ipconfig netstat nvidia-smi ver fc.exe get-uiculture get-culture get-timezone receive-job get-job wait-job`);
const READ_SUB: Record<string, RegExp> = {
  git: /^(status|log|diff|show|branch(\s+(-a|-v|-vv|--list|-r))*$|remote(\s+-v)?$|rev-parse|ls-files|describe|blame|shortlog|config\s+(--get|--list|-l)|tag(\s+-l)?$|stash\s+list|--version)/i,
  npm: /^(ls|list|view|outdated|-v|--version|root|prefix|config\s+get)/i, node: /^(-v|--version)$/i, python: /^(-V|--version)$/i, py: /^(-V|--version|-0p?)$/i, pip: /^(list|show|freeze|--version|-V)/i, cargo: /^(--version|-V|tree|metadata)/i,
  rustc: /^(--version|-V)/i, dotnet: /^(--version|--info|--list-sdks|--list-runtimes)/i, winget: /^(list|search|show|--version)/i, gh: /^(--version|auth status|repo view|pr (list|view|status|diff|checks)|issue (list|view|status)|run (list|view))/i, go: /^(version|env$|list)/i,
};
// Tools whose normal job is to change files inside the folder they run in.
const DEV = set(`npm npx pnpm yarn bun node deno tsc tsx vite eslint prettier jest vitest mocha webpack rollup esbuild electron electron-builder electron-vite next nuxt astro
  python python3 py pip pip3 uv poetry pytest ruff black mypy flask uvicorn django-admin pyinstaller pipenv virtualenv cargo rustc rustfmt clippy-driver go gofmt java javac mvn gradle gradlew dotnet msbuild csc gcc g++ clang clang++ cl cmake make ninja ctest
  git sqlite3 php composer ruby gem bundle rake lua love godot ffmpeg ffprobe magick tar 7z docker-compose pandoc typst`);
const WRITE = set(`new-item set-content add-content out-file copy-item move-item rename-item tee-object export-csv export-clixml expand-archive compress-archive set-variable new-object new-guid new-timespan start-process invoke-item invoke-webrequest invoke-restmethod start-job clear-host cls set-strictmode import-module remove-variable
  set-psdebug stop-job remove-job xcopy robocopy attrib icacls`);
const BLOCKED = set(`format-volume format format.com clear-disk initialize-disk remove-partition new-partition set-disk diskpart bcdedit vssadmin wbadmin reagentc manage-bde disable-bitlocker set-mppreference add-mppreference remove-mppreference uninstall-windowsfeature disable-computerrestore mimikatz takeown`);
const PRIVILEGED = set(`runas sudo gsudo psexec set-executionpolicy set-service new-service stop-service start-service restart-service remove-service sc.exe net net.exe netsh schtasks register-scheduledtask unregister-scheduledtask set-scheduledtask new-netfirewallrule set-netfirewallrule set-netfirewallprofile disable-netfirewallrule
  reg reg.exe regedit regsvr32 rundll32 mshta wscript cscript wmic stop-computer restart-computer shutdown logoff set-acl new-localuser add-localgroupmember enable-psremoting set-date setx dism sfc powercfg certutil bitsadmin enable-windowsoptionalfeature disable-windowsoptionalfeature`);
const INSTALLERS = set('winget choco scoop msiexec add-appxpackage remove-appxpackage install-module install-package uninstall-package install-script');
const SHELLS = set('powershell powershell.exe pwsh pwsh.exe cmd cmd.exe bash bash.exe sh wsl wsl.exe ssh scp sftp ftp telnet nc ncat');
const DISPOSABLE = set('node_modules __pycache__ .pytest_cache .mypy_cache .ruff_cache .next .vite .turbo coverage .parcel-cache');
const SAFE_TYPES = /^(system\.)?(math|string|char|int|int32|int64|double|decimal|bool|byte|datetime|datetimeoffset|timespan|guid|convert|array|regex|text\.regularexpressions\.regex|text\.encoding|text\.utf8encoding|io\.path|console|version|uri|globalization\.\w+|collections\.[\w.[\]]+|diagnostics\.stopwatch|bitconverter|net\.dns|runtime\.interopservices\.runtimeinformation|random)::/i;
const RISKY_MEMBER = /^\.(delete|kill|terminate|downloadstring|downloadfile|downloaddata|uploadstring|uploadfile|uploaddata|uploadvalues|invokeverb|shellexecute|setaccesscontrol|sendmail|send|sendasync|postasync|putasync|invokescript|invokecommand|addscript|create|moveto|copyto|encrypt)$/i;
const INLINE_RISK = /\b(rmtree|rmSync|unlinkSync|unlink|rmdir|os\.remove|removedirs|shutil\.move|child_process|subprocess|os\.system|winreg|ctypes|execSync|spawnSync|eval\(|exec\()/;

export interface CommandContext { workspace: string; roots: string[]; mode: PermissionMode; internet: boolean; created: Set<string>; downloads: Set<string>; /** The folder with Hearth's own data. */ dataDir?: string }

const base = (n: string) => path.win32.basename(n).toLowerCase().replace(/\.(exe|cmd|bat|ps1)$/i, '');
const DOCUMENT = /\.(html?|txt|md|pdf|png|jpe?g|gif|svg|webp|bmp|csv|json|xml|log|mp[34]|wav|ogg|docx|xlsx|pptx)$/i;
const LAUNCH_PARAMS = ['filepath', 'path', 'literalpath', 'argumentlist', 'args', 'workingdirectory', 'windowstyle', 'verb', 'redirectstandardoutput', 'redirectstandarderror', 'redirectstandardinput', 'credential', 'environment', 'erroraction', 'ea'];
/** What Start-Process and Invoke-Item really start, so it gets the same checks as a command typed directly. Null when that cannot be known. */
export function launched(args: string[]): { name: string; args: string[] } | null {
  const unquote = (s: string) => s.trim().replace(/^(["'])(.*)\1$/s, '$2'); let target = ''; const rest: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const m = /^-([a-z]+)(?::(.*))?$/is.exec(args[i]);
    if (!m) { if (!target) target = unquote(args[i]); else rest.push(args[i]); continue; }
    const full = LAUNCH_PARAMS.find((p) => p.startsWith(m[1].toLowerCase())); if (!full) continue;
    const value = m[2] || args[++i] || '';
    if (/path$/.test(full)) target = unquote(value); else if (/^arg/.test(full)) rest.push(value);
  }
  if (!target || /[$(@{]/.test(target) || target.includes(',')) return null;
  return { name: target, args: rest.join(' ').split(/[\s,]+/).map(unquote).filter(Boolean) };
}
// A full path to a developer tool is only trusted where Windows installs programs.
const installed = (p: string) => [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs')].some((d) => d && isInside(realPath(expand(p)), realPath(d)));

const looksLikePath = (s: string) => /^(["']?)([a-z]:[\\/]|~([\\/]|$)|\\\\|\.\.([\\/]|$)|\$env:\w+|\$home|%\w+%)/i.test(s) || /[\\/]\.\.([\\/]|$)/.test(s);

type Add = (risk: Risk, reason: string, rule?: string | null) => void;
/** Keeps commands away from Hearth's own data and its running programs. */
export function own(raw: string, f: CommandFacts, ctx: CommandContext, add: Add) {
  const words = [...f.strings, ...f.redirects, ...f.commands.flatMap((c) => [c.name, ...c.args])].map((s) => s.replace(/^["']|["']$/g, '')).filter((s) => s && s.length < 400);
  if (f.commands.some((c) => /^(stop-process|kill|spps|taskkill|pkill|killall)$/i.test(base(c.name)) && /\b(hearth|ollama)\b/i.test(c.args.join(' ')))) add('danger', 'It stops Hearth or the program that runs the AI models.');
  if (!ctx.dataDir) return; const { dataDir } = ctx;
  if (mentionsOwn(raw, dataDir) === 'exact' || words.some((w) => !/[\n*?|<>"]/.test(w) && isOwn(realPath(path.resolve(ctx.workspace, expand(w))), dataDir, ctx.roots))) add('blocked', OWN);
  else if (mentionsOwn(raw, dataDir)) add('danger', "It seems to use Hearth's own data. That can break the app or delete your conversations.");
  for (const s of ownScripts(words, ctx.workspace, dataDir)) add('danger', `The script ${s} works with Hearth's own data. That can break the app or delete your conversations.`);
}

export function classifyCommand(raw: string, f: CommandFacts, ctx: CommandContext): Verdict {
  const found: { risk: Risk; reason: string; rule: string | null }[] = [];
  const add = (risk: Risk, reason: string, rule: string | null = null) => { if (!found.some((x) => x.reason === reason)) found.push({ risk, reason, rule }); };
  const inRoots = (p: string) => { const r = realPath(path.resolve(ctx.workspace, expand(p))); return ctx.roots.some((root) => isInside(r, realPath(root))); };
  let readOnly = f.redirects.every((r) => /^\$null$/i.test(r)) && !f.members.some((m) => !SAFE_TYPES.test(m) && RISKY_MEMBER.test(m));

  own(raw, f, ctx, add);
  if (f.errors.length) add('ask', `PowerShell cannot fully read this command: ${f.errors[0]}`);
  const commands = [...f.commands];
  for (const c of commands) {
    const plain = path.win32.basename(c.name).toLowerCase(); const starter = ALIASES[plain] ?? plain;
    if (!c.dynamic && /^(start-process|invoke-item)$/.test(starter)) {
      const t = launched(c.args);
      if (!t) add('ask', 'It starts a program whose name is only known at run time.');
      else if (/^[a-z][a-z0-9+.-]+:/i.test(t.name)) { if (!/^(https?:\/\/(localhost|127\.0\.0\.1)([:/]|$)|file:)/i.test(t.name)) add('ask', `It opens ${t.name} in another program.`); }
      else if (t.name !== '.' && !DOCUMENT.test(t.name)) commands.push({ ...t, dynamic: false });
    }
    if (c.dynamic) { add('ask', 'It runs a command whose name is only known at run time.'); readOnly = false; continue; }
    const isPath = /[\\/]/.test(c.name); const short = isPath ? base(c.name) : c.name.toLowerCase(); const bare = base(c.name);
    const name = isPath ? short : ALIASES[short] ?? short; const args = c.args.join(' '); const tool = DEV.has(bare) || READ_SUB[bare] ? bare : name;
    const has = (re: RegExp) => re.test(args);
    if (!(READ.has(name) || READ_SUB[tool]?.test(args))) readOnly = false;

    if (BLOCKED.has(name) || BLOCKED.has(bare)) { add('blocked', `"${c.name}" can destroy data or switch off protection, so it is never run.`); continue; }
    if (PRIVILEGED.has(name) || PRIVILEGED.has(bare)) { add('danger', `"${c.name}" changes Windows itself or runs with higher rights.`); continue; }
    if (name === 'remove-item') {
      const targets = c.args.filter((a, i) => !a.startsWith('-') && !/^-(filter|include|exclude|erroraction|ea)$/i.test(c.args[i - 1] ?? ''));
      const harmless = targets.length > 0 && targets.every((t) => !/[*?$]/.test(t) && inRoots(t) && (DISPOSABLE.has(path.win32.basename(t).toLowerCase()) || ctx.created.has(realPath(path.resolve(ctx.workspace, expand(t))).toLowerCase())));
      if (!harmless) add('danger', `It permanently deletes: ${targets.join(', ') || 'items from a pipeline'}`);
      continue;
    }
    if (name === 'clear-content' || name === 'clear-item' || name === 'clear-recyclebin') { add('danger', `"${c.name}" erases content.`); continue; }
    if (name === 'invoke-expression') { add('danger', 'It runs text as a command, which hides what will really happen.'); continue; }
    if (name === 'add-type') { add('ask', 'It loads compiled code into PowerShell.', 'cmd:add-type'); continue; }
    if (name === 'stop-process' || bare === 'taskkill') { add('ask', 'It closes a running program, and unsaved work in that program is lost.'); continue; }
    if (INSTALLERS.has(bare)) { if (!READ_SUB[bare]?.test(args)) add('danger', `"${c.name}" installs or removes software on this computer.`); continue; }
    if (SHELLS.has(name) || SHELLS.has(bare)) {
      if (/^(powershell|pwsh)$/.test(bare) && has(/-(e|en|enc|encodedcommand)\b/i)) add('danger', 'It runs an encoded command that cannot be read.');
      else add('ask', `It runs commands through another program ("${c.name}"), where they cannot be checked one by one.`);
      continue;
    }
    if (/^(set-itemproperty|new-itemproperty|remove-itemproperty)$/.test(name) || (/^(new-item|copy-item|move-item|rename-item|set-item)$/.test(name) && has(/\bhk(lm|cu|cr|u)(:|\\)|registry::/i))) { add('danger', 'It changes the Windows registry or file attributes.'); continue; }
    if (name === 'start-process' && has(/-v[a-z]*[:\s]\s*["']?runas/i)) { add('danger', 'It asks for administrator rights.'); continue; }
    if (name === 'robocopy' && has(/\/(mir|purge|move|mov)\b/i)) add('danger', 'This robocopy option deletes files.');
    if (name === 'icacls' || name === 'attrib') add('ask', `"${c.name}" changes file permissions or attributes.`);
    if (tool === 'git') {
      if (has(/^(-C\s+\S+\s+)?(reset\s+.*--hard|clean\b|checkout\s+(.*\s)?(--|\.)(\s|$)|restore\b|stash\s+(drop|clear)|branch\s+.*-D|push\s+.*(--force|-f\b|--delete|--mirror)|filter-branch|reflog\s+expire|gc\s+.*--prune|update-ref|rebase)/)) add('danger', 'This git command can discard work.');
      else if (has(/^push\b/)) add('danger', 'It uploads your code to a remote server.');
      else if (has(/^config\s+.*--(global|system)/)) add('ask', 'It changes your git settings for every project.', 'cmd:git config');
    }
    if (bare === 'gh' && !READ_SUB.gh.test(args)) add('danger', 'It acts on your GitHub account.');
    if (/^(npm|pnpm|yarn|cargo|twine|poetry|gem|dotnet)$/.test(tool) && has(/\b(publish|upload|deploy|login|adduser|token|unpublish)\b/) && !has(/^(run|test|exec)\b/)) add('danger', 'It publishes something or uses an account.');
    if (/^(npm|pnpm|yarn|bun)$/.test(tool) && has(/(^|\s)(-g|--global)(\s|$)|\bglobal\b/)) add('ask', 'It installs a package for the whole computer, not just this project.', 'cmd:npm -g');
    if ((/^pip3?$/.test(tool) || (/^(python3?|py)$/.test(tool) && has(/-m\s+pip\b/))) && has(/\b(un)?install\b/) && !/[\\/](\.?venv|env)[\\/]/i.test(c.name) && !/activate/i.test(raw)) add('ask', "It changes the computer's shared Python packages instead of a project environment.", 'cmd:pip install');
    if (/^(node|deno|bun|python3?|py|ruby|php|perl|lua)$/.test(tool) && has(/(^|\s)(-e|-c|-p|--eval|--print|-r)(\s|$)/) && INLINE_RISK.test(args)) add('ask', 'Its inline code deletes files or starts other programs.');
    if (/^(invoke-webrequest|invoke-restmethod)$/.test(name) || /^(curl|wget)$/.test(bare)) {
      if (!ctx.internet && !has(/https?:\/\/(localhost|127\.0\.0\.1)/i)) add('blocked', 'Internet access is switched off in Settings.');
      if (has(/-(method\s+["']?(post|put|patch|delete)|body|infile|form)\b/i) || has(/(^|\s)(-d|--data\S*|-F|--form\S*|-T|--upload-file|-X\s*(POST|PUT|PATCH|DELETE))(\s|$|@)/)) { if (!has(/https?:\/\/(localhost|127\.0\.0\.1)/i)) add('danger', 'It sends data to another computer on the internet.'); }
    }
    if (isPath || /\.(exe|bat|cmd|ps1|msi)$/i.test(c.name)) {
      if (ctx.downloads.has(path.win32.basename(c.name).toLowerCase())) add('danger', `It runs "${c.name}", which was downloaded during this conversation.`);
      else if (!inRoots(c.name) && !(DEV.has(bare) && (!path.win32.isAbsolute(expand(c.name)) || installed(c.name)))) add('ask', `It runs a program outside the workspace: ${c.name}`, `cmd:${c.name.toLowerCase()}`);
      continue;
    }
    if (!READ.has(name) && !WRITE.has(name) && !DEV.has(tool) && !READ_SUB[tool]?.test(args)) add('ask', `"${c.name}" is not on the list of known developer tools.`, `cmd:${bare}`);
  }
  for (const c of f.commands) for (const a of c.args) if (ctx.downloads.has(path.win32.basename(a).toLowerCase()) && /\.(exe|msi|bat|cmd|ps1|py|js|vbs|jar)$/i.test(a) && /^(start-process|invoke-item|node|python3?|py|java)$/.test(ALIASES[base(c.name)] ?? base(c.name))) add('danger', `It runs "${a}", which was downloaded during this conversation.`);

  for (const m of f.members) {
    if (m.includes('::')) {
      if (SAFE_TYPES.test(m) || /^(system\.)?environment::(get|exit|newline|machinename|username|osversion)/i.test(m)) continue;
      if (/::new$/i.test(m) && !/net\.|process|com/i.test(m)) continue;
      readOnly = false;
      if (/environment::setenvironmentvariable/i.test(m)) add('ask', 'It changes environment variables.');
      else if (/::(delete|move|replace|kill|start)/i.test(m)) add('danger', `It calls ${m}, which can remove files or start programs.`);
      else add('ask', `It calls .NET code directly: ${m}`, `net:${m.toLowerCase()}`);
    } else if (RISKY_MEMBER.test(m)) add('ask', `It calls ${m}() on an object, which can change files, programs or the network.`);
  }

  // The programs themselves were judged above.
  const programs = new Set(commands.filter((c) => DEV.has(base(c.name)) && installed(c.name)).map((c) => c.name));
  const mentioned = [...f.strings.filter((s) => !programs.has(s)), ...f.redirects, ...f.commands.flatMap((c) => c.args)].map((s) => s.replace(/^["']|["']$/g, '')).filter((s) => s.length < 400);
  for (const s of mentioned) {
    if (/^https?:/i.test(s)) continue;
    if (isSensitive(expand(s)) || isSensitive(`\\${s}`)) add('danger', `It touches a file that usually holds credentials: ${s}`);
    else if (looksLikePath(s) && !/^\$env:(path|node_env|temp|tmp)$/i.test(s) && !inRoots(s) && !isInside(realPath(expand(s)), os.tmpdir())) {
      const dir = path.resolve(ctx.workspace, expand(s));
      add('ask', `It uses a location outside the workspace: ${s}`, `${readOnly ? 'cmdread' : 'cmdpath'}:${dir.toLowerCase()}`);
    }
  }

  if (ctx.mode === 'readonly' && !readOnly) return { risk: 'blocked', reasons: ['Read-only mode is on, and this command may change something.'], rule: null };
  if (ctx.mode === 'ask' && !readOnly && !found.length) add('ask', 'You chose to be asked before every change.', `cmd:${f.commands.map((c) => base(c.name)).join('+')}`);
  const order: Risk[] = ['safe', 'ask', 'danger', 'blocked'];
  const risk = found.reduce<Risk>((r, x) => (order.indexOf(x.risk) > order.indexOf(r) ? x.risk : r), 'safe');
  // One reusable rule only makes sense when there is exactly one thing to approve.
  return { risk, reasons: found.map((x) => x.reason), rule: risk === 'ask' && found.length === 1 ? found[0].rule : null };
}

/** File names a command saves from the internet, so that running them later is never silent. */
export function downloadedNames(f: CommandFacts): string[] {
  const out: string[] = [];
  for (const c of f.commands) {
    if (!/^(invoke-webrequest|invoke-restmethod|iwr|irm|curl|wget|start-bitstransfer)$/.test(base(c.name))) continue;
    c.args.forEach((a, i) => { if (/^(-outfile|-o|--output|-destination)$/i.test(c.args[i - 1] ?? '')) out.push(path.win32.basename(a).toLowerCase()); if (a === '-O') { const u = c.args.find((x) => /^https?:/i.test(x)); if (u) out.push(path.win32.basename(u.split(/[?#]/)[0]).toLowerCase()); } });
  }
  return out;
}
