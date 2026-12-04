import fs from 'node:fs';
import path from 'node:path';
import { fold, WINDOWS } from '../platform/os';
import { classifyCommand, downloadedNames, parseCommand, translateChains } from '../security/commands';
import { redact } from '../security/redact';
import { compressOutput } from '../services/text';
import { access } from './filesystem';
import { confirm, fail, ok, type Tool, type ToolContext } from './types';

export function noteHost(ctx: ToolContext, host: string) {
  host = host.toLowerCase();
  if (/^(localhost|127\.|\[?::1)/.test(host) || ctx.state.hosts.has(host)) return;
  ctx.state.hosts.add(host);
  ctx.services.emit({ type: 'network', conversationId: ctx.conversation.id, host });
}

/** Checks a command against the rules and asks the user when needed. Returns a refusal, or null when it may run. */
export async function authorize(ctx: ToolContext, command: string, cwd: string, tool = 'run_command'): Promise<string | null> {
  const facts = await parseCommand(command);
  if (facts.errors.length && !facts.commands.length) return `${WINDOWS ? 'PowerShell' : 'Hearth'} cannot read this command: ${facts.errors.slice(0, 2).join(' ')}`;
  const v = classifyCommand(command, facts, {
    workspace: cwd, roots: ctx.roots, mode: ctx.conversation.mode, internet: ctx.services.settings().internet, created: ctx.state.created, downloads: ctx.state.downloads, dataDir: ctx.services.dataDir,
  });
  if (v.risk === 'blocked') { ctx.decisions.push('blocked'); return `Not allowed: ${v.reasons.join(' ')}`; }
  if (v.risk !== 'safe') {
    const no = await confirm(ctx, { tool, title: 'Run a command', detail: redact(command), reasons: v.reasons, risk: v.risk, rule: v.rule });
    if (no) return no;
  }
  downloadedNames(facts).forEach((n) => ctx.state.downloads.add(n));
  for (const m of command.matchAll(/https?:\/\/([\w.-]+)/gi)) noteHost(ctx, m[1]);
  if (/\b(npm|pnpm|yarn)(\.cmd)?\s+(i|install|ci|add|create|init|exec)\b|\bnpx\b/i.test(command)) noteHost(ctx, 'registry.npmjs.org');
  if (/\bpip3?\b.*\binstall\b/i.test(command)) noteHost(ctx, 'pypi.org');
  return null;
}

const HINTS: [RegExp, string][] = [
  [/command not found/i, 'That program is not installed or not on PATH. Check the spelling, or look for it with command -v.'],
  [/externally-managed-environment/i, 'This system protects its shared Python packages. Use a virtual environment: python3 -m venv .venv, then .venv/bin/python -m pip install ...'],
  [/is not recognized as the name of a cmdlet/i, 'That program is not installed or not on PATH. Check the spelling, or look for it with Get-Command.'],
  [/EADDRINUSE|address already in use/i, 'The port is taken. Use another port, or stop your earlier background process.'],
  [/Cannot find module|ERR_MODULE_NOT_FOUND/i, 'A module is missing. Check the import path, or install the package.'],
  [/ModuleNotFoundError/i, 'A Python package is missing. Use a virtual environment: ' + (WINDOWS ? 'python -m venv .venv, then .\\.venv\\Scripts\\python -m pip install ...' : 'python3 -m venv .venv, then .venv/bin/python -m pip install ...')],
  [/missing the terminator/i, 'PowerShell could not read the quotes. Put longer code in a file and run the file.'],
];

export const shellTools: Tool[] = [
  {
    name: 'run_command',
    description: `Run a ${WINDOWS ? 'Windows PowerShell 5.1' : 'Bash'} command and get its output and exit code. Programs must not wait for keyboard input. Set background for servers, watchers and windows that stay open.`,
    parameters: {
      type: 'object', required: ['command'],
      properties: {
        command: { type: 'string', description: 'The command' }, cwd: { type: 'string', description: 'Folder to run in, default is the workspace' },
        timeout: { type: 'integer', description: 'Seconds before it is stopped' }, background: { type: 'boolean', description: 'Keep it running and return after its first output' },
        wait_for: { type: 'string', description: 'With background: text that shows it is ready' },
      },
    },
    title: (a) => String(a.command ?? '').split('\n')[0].slice(0, 120),
    run: async (a, ctx) => {
      if (typeof a.command !== 'string' || !a.command.trim()) return fail('command is required.');
      const command = WINDOWS ? translateChains(a.command.trim()) : a.command.trim();
      const dir = await access(ctx, a.cwd || '.', 'read', 'run_command');
      if (dir.error !== undefined) return fail(dir.error);
      if (!fs.existsSync(dir.path) || !fs.statSync(dir.path).isDirectory()) return fail(`The folder ${a.cwd} does not exist.`);
      const no = await authorize(ctx, command, dir.path);
      if (no) return fail(no);
      const pm = ctx.services.processes;

      if (a.background) {
        const { id } = pm.start(ctx.conversation.id, command, dir.path, ctx.onOutput).info;
        await pm.waitFor(id, a.wait_for ? 60000 : 6000, a.wait_for || undefined, ctx.signal);
        const out = compressOutput(pm.newOutput(id), 3000); const i = pm.get(id);
        if (!i.running) return i.exitCode === 0 ? ok(`The program ended on its own with exit code 0.\n${out}`, 'ended') : fail(`The program ended with exit code ${i.exitCode}.\n${out}`, `exit ${i.exitCode}`);
        ctx.state.unverified.clear();
        const late = a.wait_for && !i.output.toLowerCase().includes(String(a.wait_for).toLowerCase()) ? ` "${a.wait_for}" has not appeared yet.` : '';
        return ok(`Running in the background as process ${id}.${late} Use the process tool to see more output or stop it.\n${out || '(no output yet)'}`, `running ${id}`);
      }

      const limit = Math.min(3600, Math.max(5, Number(a.timeout) || ctx.services.settings().commandTimeoutSec)) * 1000;
      const r = await pm.runToEnd(ctx.conversation.id, command, dir.path, limit, ctx.signal, ctx.onOutput);
      let out = compressOutput(r.output);
      if (r.output.length > out.length + 3000) {
        const f = path.join(ctx.services.dataDir, 'outputs', `${ctx.callId}.txt`);
        fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, r.output);
        ctx.state.grantedFiles.add(fold(f)); out += `\n[full output: ${f}]`;
      }
      const took = `${(r.ms / 1000).toFixed(1)}s`;
      if (r.timedOut) return fail(`The command was stopped after ${limit / 1000} seconds. If it is a server or stays open, run it with background. If it waits for input, pass the answers as options.\n${out}`, 'timed out');
      if (r.exitCode !== 0) {
        const hint = HINTS.find(([re]) => re.test(r.output))?.[1];
        return { ok: false, content: `Exit code ${r.exitCode} (${took})\n${out || '(no output)'}${hint ? `\nHint: ${hint}` : ''}`, summary: `exit ${r.exitCode}, ${took}` };
      }
      // Installing packages or looking around does not prove that changed code works.
      if (/\b(test|build|run|start|check|lint)\b|\b(node|python|py|tsc|cargo|dotnet|go|gcc|g\+\+|javac?)(\.exe)?\s|[\\/][\w.-]+\.(exe|ps1|bat|cmd|sh)\b|(^|[;&|]\s*)\.\/[\w./-]+|\bpython3\s/i.test(command) && !/\bpip\b|--version/.test(command)) ctx.state.unverified.clear();
      return ok(`Exit code 0 (${took})\n${out || '(no output)'}`, `exit 0, ${took}`);
    },
  },
  {
    name: 'process', description: 'Manage background processes you started: list them, read new output, or stop one.',
    parameters: { type: 'object', properties: { action: { type: 'string', enum: ['list', 'output', 'stop'] }, id: { type: 'string', description: 'Process id, for output and stop' } }, required: ['action'] },
    title: (a) => `${({ list: 'List processes', output: 'Read output of', stop: 'Stop' } as Record<string, string>)[a.action] ?? 'Process'} ${a.id ?? ''}`.trim(),
    run: async (a, ctx) => {
      const pm = ctx.services.processes; const mine = pm.list(ctx.conversation.id);
      if (a.action === 'list') return ok(mine.map((i) => `${i.id} ${i.running ? 'running' : `ended, exit code ${i.exitCode}`}: ${i.command.split('\n')[0].slice(0, 150)}`).join('\n') || 'No background processes.');
      if (!mine.some((i) => i.id === a.id)) return fail(`There is no process "${a.id}". Yours: ${mine.map((i) => i.id).join(', ') || 'none'}`);
      if (a.action === 'stop') { await pm.stop(a.id); return pm.get(a.id).running ? fail('It could not be stopped.') : ok(`Stopped ${a.id}.`); }
      await pm.waitFor(a.id, 1500, undefined, ctx.signal);
      const i = pm.get(a.id);
      return ok(`${i.running ? 'Still running.' : `Ended with exit code ${i.exitCode}.`}\n${compressOutput(pm.newOutput(a.id), 4000) || '(no new output)'}`);
    },
  },
];
