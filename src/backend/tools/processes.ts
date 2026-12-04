import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AppEvent, ProcessInfo } from '@shared/types';
import { WINDOWS } from '../platform/os';
import { POWERSHELL } from '../security/commands';
import { redact, safeEnv } from '../security/redact';

const MAX_KEEP = 400_000;
interface Running { info: ProcessInfo; child: ChildProcess; script: string; readAt: number; total: number; closed: Promise<void>; waiters: Set<() => void> }

const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
/** Ends a program together with everything it started. Outside Windows that only works when it was started with `detached`. */
export async function killTree(pid: number) {
  if (WINDOWS) return taskkill(pid);
  const target = alive(-pid) ? -pid : pid; const send = (s: NodeJS.Signals) => { try { process.kill(target, s); } catch { /* it is already gone */ } };
  send('SIGTERM'); for (let i = 0; i < 20 && alive(target); i++) await new Promise((r) => setTimeout(r, 100)); if (alive(target)) send('SIGKILL');
}
function taskkill(pid: number) {
  return new Promise<void>((r) => { const k = spawn('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }); k.on('close', () => r()); k.on('error', () => r()); });
}

const BASH = ['/bin/bash', '/usr/bin/bash', '/usr/local/bin/bash', '/run/current-system/sw/bin/bash'].find((f) => fs.existsSync(f)) ?? 'bash';
/** Runs PowerShell or Bash commands, in the foreground with a time limit or in the background until stopped. */
export class ProcessManager {
  private all = new Map<string, Running>();
  constructor(private emit: (e: AppEvent) => void, private env: () => Record<string, string> = () => ({})) {}

  start(conversationId: string, command: string, cwd: string, onOutput?: (s: string) => void): Running {
    const id = randomUUID().slice(0, 8);
    const script = path.join(os.tmpdir(), `hearth-${id}.${WINDOWS ? 'ps1' : 'sh'}`);
    if (!WINDOWS) fs.writeFileSync(script, `${command}\n`, { mode: 0o600, flag: 'wx' });
    // The exit code of the last program wins; otherwise the success of the last PowerShell statement decides.
    else fs.writeFileSync(script, `﻿$ProgressPreference='SilentlyContinue'\n[Console]::OutputEncoding=New-Object Text.UTF8Encoding($false)\n$OutputEncoding=[Console]::OutputEncoding\n$PSDefaultParameterValues['Out-File:Encoding']='utf8'\n$PSDefaultParameterValues['Set-Content:Encoding']='utf8'
$PSDefaultParameterValues['Get-Content:Encoding']='utf8'\n$global:LASTEXITCODE=0\n${command}\n$__ok=$?\nif ($LASTEXITCODE) { exit $LASTEXITCODE }\nif (-not $__ok) { exit 1 }\nexit 0\n`, 'utf8');
    // On Linux every command gets a group of its own, so everything it starts can be ended together.
    const child = spawn(WINDOWS ? POWERSHELL : BASH, WINDOWS ? ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script] : ['--noprofile', '--norc', script], {
      cwd, windowsHide: true, detached: !WINDOWS, stdio: ['ignore', 'pipe', 'pipe'],
      env: safeEnv({ CI: 'true', npm_config_yes: 'true', npm_config_fund: 'false', npm_config_audit: 'false', NO_COLOR: '1', PYTHONUTF8: '1', PYTHONUNBUFFERED: '1', PIP_DISABLE_PIP_VERSION_CHECK: '1', GIT_TERMINAL_PROMPT: '0', ...this.env() }),
    });
    const info: ProcessInfo = { id, conversationId, command: redact(command), pid: child.pid ?? 0, running: true, exitCode: null, startedAt: Date.now(), output: '' };
    const r: Running = { info, child, script, readAt: 0, total: 0, closed: Promise.resolve(), waiters: new Set() };
    const take = (s: string) => {
      s = redact(s); info.output = (info.output + s).slice(-MAX_KEEP); r.total += s.length;
      onOutput?.(s); r.waiters.forEach((w) => w());
    };
    child.stdout!.setEncoding('utf8').on('data', take); child.stderr!.setEncoding('utf8').on('data', take);
    r.closed = new Promise((resolve) => {
      const end = (code: number | null) => { if (!info.running) return; info.running = false; info.exitCode = code; fs.rmSync(script, { force: true }); r.waiters.forEach((w) => w()); this.publish(r); resolve(); };
      child.on('error', (e) => { take(String(e.message)); end(-1); });
      child.on('close', (code) => end(code));
      // Grandchildren may hold the pipes open after the shell itself has ended.
      child.on('exit', (code) => setTimeout(() => end(code), 1500));
    });
    this.all.set(id, r); this.publish(r);
    return r;
  }
  private publish(r: Running) { this.emit({ type: 'process', process: { ...r.info, output: r.info.output.slice(-20000) } }); }

  async runToEnd(conversationId: string, command: string, cwd: string, timeoutMs: number, signal: AbortSignal, onOutput: (s: string) => void) {
    const r = this.start(conversationId, command, cwd, onOutput);
    let timedOut = false; const stop = () => void this.kill(r);
    const timer = setTimeout(() => { timedOut = true; stop(); }, timeoutMs);
    signal.addEventListener('abort', stop); if (signal.aborted) stop();
    await r.closed; if (!WINDOWS && r.info.pid && alive(-r.info.pid)) await killTree(r.info.pid); clearTimeout(timer); signal.removeEventListener('abort', stop);
    this.all.delete(r.info.id);
    return { output: r.info.output, exitCode: r.info.exitCode, timedOut, ms: Date.now() - r.info.startedAt };
  }
  /** Wait until a background process prints the wanted text, ends, or the time is up. */
  async waitFor(id: string, ms: number, text: string | undefined, signal: AbortSignal) {
    const r = this.must(id); const end = Date.now() + ms;
    while (r.info.running && Date.now() < end && !signal.aborted && !(text && r.info.output.toLowerCase().includes(text.toLowerCase()))) {
      await new Promise<void>((resolve) => { const w = () => { clearTimeout(t); r.waiters.delete(w); resolve(); }; const t = setTimeout(w, Math.min(500, Math.max(1, end - Date.now()))); r.waiters.add(w); });
    }
  }
  newOutput(id: string) { const r = this.must(id); const fresh = r.total - r.readAt; r.readAt = r.total; return fresh > 0 ? r.info.output.slice(-fresh) : ''; }
  private must(id: string) { const r = this.all.get(id); if (!r) throw new Error(`There is no background process "${id}". Running: ${[...this.all.values()].filter((x) => x.info.running).map((x) => x.info.id).join(', ') || 'none'}`); return r; }
  get(id: string) { return this.must(id).info; }
  private async kill(r: Running) { if (r.info.pid && (r.info.running || (!WINDOWS && alive(-r.info.pid)))) await killTree(r.info.pid); await Promise.race([r.closed, new Promise((x) => setTimeout(x, 4000))]); }
  async stop(id: string) { await this.kill(this.must(id)); }
  list(conversationId: string) { return [...this.all.values()].map((r) => r.info).filter((i) => i.conversationId === conversationId); }
  async stopAll(conversationId?: string) { await Promise.all([...this.all.values()].filter((r) => !conversationId || r.info.conversationId === conversationId).map((r) => this.kill(r))); }
}
