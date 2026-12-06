import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { TailscaleState } from '@shared/types';

// Tailscale gives this PC a name on the internet with a real certificate (Funnel), without opening ports on the router.
// Hearth only uses the tailscale command that comes with it, and only ever changes the HTTPS port 443 of this PC,
// and only when nothing else is served there.

export type Run = (exe: string, args: string[], timeoutMs: number) => Promise<{ code: number; out: string }>;
const run: Run = (exe, args, timeoutMs) => new Promise((done) => {
  execFile(exe, args, { timeout: timeoutMs, windowsHide: true, maxBuffer: 4 * 1048576 }, (e, stdout, stderr) => done({ code: e ? (typeof e.code === 'number' ? e.code : 1) : 0, out: `${stdout}${stderr}`.trim() }));
});

/** Where the tailscale command is on this system, or ''. */
export function findTailscale(exists = fs.existsSync, env = process.env, platform = process.platform): string {
  const places = platform === 'win32'
    ? [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Programs')].filter(Boolean).map((d) => path.join(d!, 'Tailscale', 'tailscale.exe'))
    : ['/usr/bin/tailscale', '/usr/local/bin/tailscale', '/usr/sbin/tailscale', '/snap/bin/tailscale', '/opt/homebrew/bin/tailscale', '/Applications/Tailscale.app/Contents/MacOS/Tailscale'];
  return places.find((p) => exists(p)) ?? '';
}

const json = (s: string): any => { try { return JSON.parse(s.slice(s.indexOf('{'))); } catch { return null; } };
export const funnelTarget = (port: number) => `http://127.0.0.1:${port}`;

/** What Tailscale serves on port 443 of this PC: our address, something else, or nothing. */
export function servedOn443(config: any, name: string): { proxy: string; funnel: boolean } | null {
  const web = config?.Web?.[`${name}:443`]; if (!web) return null;
  return { proxy: String(web.Handlers?.['/']?.Proxy ?? Object.values(web.Handlers ?? {}).map((h: any) => h?.Proxy ?? h?.Path ?? h?.Text ?? '?')[0] ?? ''), funnel: !!config?.AllowFunnel?.[`${name}:443`] };
}

export class Tailscale {
  constructor(private o: { exe?: () => string; run?: Run } = {}) {}
  private exe() { return (this.o.exe ?? findTailscale)(); }
  private run(args: string[], ms = 15000) { return (this.o.run ?? run)(this.exe(), args, ms); }

  async state(port: number): Promise<TailscaleState> {
    const s: TailscaleState = { installed: false, running: false, signedIn: false, name: '', ips: [], funnelAllowed: null, funnelOn: false, otherOn443: '', error: '' };
    if (!this.exe()) return s; s.installed = true;
    const st = await this.run(['status', '--json'], 8000); const j = json(st.out);
    if (!j) { s.error = st.out.split('\n')[0] || 'Tailscale does not answer.'; return s; }
    s.running = j.BackendState !== 'NoState' && j.BackendState !== 'Stopped' && !!j.BackendState;
    s.signedIn = j.BackendState === 'Running'; if (!s.signedIn) return s;
    s.name = String(j.Self?.DNSName ?? '').replace(/\.$/, ''); s.ips = (j.Self?.TailscaleIPs ?? j.TailscaleIPs ?? []).map(String);
    const caps = j.Self?.CapMap ? Object.keys(j.Self.CapMap) : null;
    s.funnelAllowed = caps ? caps.includes('funnel') && caps.includes('https') : null;
    const f = await this.run(['funnel', 'status', '--json'], 8000); const served = servedOn443(json(f.out) ?? {}, s.name);
    if (served && served.proxy === funnelTarget(port)) s.funnelOn = served.funnel; else if (served) s.otherOn443 = served.proxy || 'another service';
    return s;
  }

  /** Puts Hearth on the internet at https://<name>/, or takes it off. Returns an error text, or '' when it worked. */
  async funnel(on: boolean, port: number): Promise<{ error: string; link: string }> {
    const s = await this.state(port);
    if (!s.installed) return { error: 'Tailscale is not installed on this PC.', link: '' };
    if (!s.signedIn) return { error: on ? 'Sign in to Tailscale on this PC first.' : '', link: '' };
    if (s.otherOn443) return { error: on ? `Tailscale already serves ${s.otherOn443} at https://${s.name}/. Hearth leaves it as it is. Remove it first with "tailscale funnel --https=443 off" if you no longer need it.` : '', link: '' };
    if (!on && !s.funnelOn) return { error: '', link: '' };
    const r = on ? await this.run(['funnel', '--bg', '--yes', '--https=443', funnelTarget(port)], 25000) : await this.run(['funnel', '--yes', '--https=443', 'off'], 15000);
    if (r.code === 0) return { error: '', link: '' };
    const link = r.out.match(/https:\/\/login\.tailscale\.com\/\S+/)?.[0] ?? '';
    if (link) return { error: 'Funnel has to be allowed for your Tailscale network once. Open the link, allow it, and try again.', link };
    if (/access denied|permission|operator/i.test(r.out)) return { error: process.platform === 'linux' ? 'Tailscale needs permission for your user once. Run "sudo tailscale set --operator=$USER" in a terminal, then try again.' : `Tailscale refused: ${r.out.split('\n')[0]}`, link: '' };
    return { error: r.out.split('\n')[0] || 'Tailscale did not answer.', link: '' };
  }
}
