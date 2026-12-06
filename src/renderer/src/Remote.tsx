import { Check, Copy, ExternalLink, RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { RemoteStatus } from '@shared/types';
import { ago, api, LINUX, native, web, WINDOWS } from './api';
import { attempt, toast } from './store';
import { Toggle } from './ui';

const TAILSCALE = 'https://tailscale.com/download';
const KIND = { internet: 'From anywhere', home: 'In your home network', pc: 'On this PC' } as const;

/** Remote access, as it is set up on the PC. In a browser on a phone this page only shows who is signed in. */
export function RemoteSettings() {
  if (web) return <ThisDevice />;
  return <OnThePc />;
}

function ThisDevice() {
  return <><h2>Remote access</h2>
    <p className="dim">You use Hearth on your PC from {web!.device}. The models run on the PC; this device only shows the app.</p>
    <p className="small dim">Turning remote access on or off, the password and the list of devices can be changed on the PC itself, under Settings, Remote access.</p>
    <div className="line"><div><b style={{ fontWeight: 550 }}>Sign out on this device</b><p className="small dim">You need the password to come back.</p></div><button className="btn small" onClick={() => void web!.logout()}>Sign out</button></div>
  </>;
}

function Copyable({ url }: { url: string }) {
  const [done, setDone] = useState(false);
  return <><button className="ghost" aria-label={`Copy ${url}`} title="Copy" onClick={() => void attempt(async () => { await native.copy(url); setDone(true); setTimeout(() => setDone(false), 1500); })}>{done ? <Check size={14} /> : <Copy size={14} />}</button>
    <button className="ghost" aria-label={`Open ${url} in the browser`} title="Open in the browser" onClick={() => void native.openLink(url)}><ExternalLink size={14} /></button></>;
}

function OnThePc() {
  const [s, setS] = useState<RemoteStatus | null>(null); const [busy, setBusy] = useState(''); const [pw, setPw] = useState({ a: '', b: '' }); const [checks, setChecks] = useState<{ name: string; ok: boolean; detail: string }[] | null>(null);
  const load = () => void api.remoteStatus().then(setS).catch((e) => toast((e as Error).message, 'error'));
  useEffect(() => { load(); const t = setInterval(load, 5000); window.addEventListener('remote', load); return () => { clearInterval(t); window.removeEventListener('remote', load); }; }, []);
  const change = async (what: string, fn: () => Promise<RemoteStatus>) => { setBusy(what); const r = await attempt(fn); if (r) setS(r); setBusy(''); };
  const savePassword = async () => {
    if (pw.a !== pw.b) return toast('The two passwords are not the same.', 'error');
    await change('password', () => api.setRemotePassword(pw.a)); setPw({ a: '', b: '' });
  };
  if (!s) return <><h2>Remote access</h2><p className="dim">Loading</p></>;
  const t = s.tailscale;
  return <><h2>Remote access</h2>
    <p className="dim">Use Hearth from your phone, a tablet or another computer, with only a browser there. The models keep running on this PC. Nothing can reach Hearth until you turn this on.</p>

    <section className="col" aria-label="Password">
      <h3>1. A password for other devices</h3>
      <p className="small dim">{s.hasPassword ? 'A password is set. A new one signs out every device.' : 'Choose a long password that you use nowhere else, with at least 10 characters. Hearth only keeps a scrambled form of it.'}</p>
      <div className="two">
        <div className="field"><label htmlFor="rp1">{s.hasPassword ? 'New password' : 'Password'}</label><input id="rp1" type="password" autoComplete="new-password" value={pw.a} onChange={(e) => setPw({ ...pw, a: e.target.value })} /></div>
        <div className="field"><label htmlFor="rp2">Repeat it</label><input id="rp2" type="password" autoComplete="new-password" value={pw.b} onChange={(e) => setPw({ ...pw, b: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter' && pw.a) void savePassword(); }} /></div>
      </div>
      <div><button className="btn small" disabled={!pw.a || busy === 'password'} onClick={() => void savePassword()}>{busy === 'password' ? 'Saving' : s.hasPassword ? 'Change the password' : 'Set the password'}</button></div>
    </section>

    <section className="col" aria-label="Turn on">
      <h3>2. Turn it on</h3>
      <Toggle label="Allow other devices" hint={s.hasPassword ? 'Hearth then answers devices that know the password. Turn it off, and no device can reach it any more.' : 'Set a password first.'} value={s.enabled} onChange={(v) => void change('enabled', () => api.updateRemote({ enabled: v }))} />
      {s.error && <div className="problem"><span>{s.error}</span></div>}
      <Toggle label="In your home network" hint={`For phones in the same Wi-Fi. The connection is encrypted with a certificate Hearth made itself, so the browser warns the first time: check that the fingerprint below matches, then continue.${WINDOWS ? ' Windows may ask whether Hearth may use private networks: allow it.' : ''}`} value={s.lan} onChange={(v) => void change('lan', () => api.updateRemote({ lan: v }))} />
      {s.lan && s.fingerprint && <p className="small dim">Fingerprint of the certificate (SHA-256): <span className="mono" style={{ overflowWrap: 'anywhere' }}>{s.fingerprint}</span></p>}
    </section>

    <section className="col" aria-label="From anywhere">
      <h3>3. From anywhere, with Tailscale Funnel</h3>
      <p className="small dim">Tailscale is a free program for this PC that gives Hearth an address such as https://my-pc.example.ts.net with a real certificate, without opening ports on your router. Your phone needs nothing but a browser. Tailscale forwards the encrypted connection; your conversations stay on this PC.</p>
      <div className="rows">
        <div className="row"><i className={`dot ${t.signedIn ? 'ok' : t.installed ? 'wait' : ''}`} /><span className="grow">{!t.installed ? 'Tailscale is not installed on this PC.' : !t.running ? 'Tailscale is installed, but not running. Start it.' : !t.signedIn ? 'Tailscale is installed. Open it and sign in.' : `Signed in as ${t.name}`}</span>
          {!t.installed && <button className="btn small" onClick={() => void native.openLink(TAILSCALE)}>Download Tailscale</button>}
          <button className="ghost" aria-label="Check Tailscale again" title="Check again" onClick={load}><RefreshCw size={14} /></button></div>
        {t.signedIn && t.funnelAllowed === false && <div className="row"><i className="dot wait" /><span className="grow">Funnel is not allowed for your Tailscale network yet. Turn it on below; Tailscale then shows a link to allow it once.</span></div>}
        {t.otherOn443 && <div className="row"><i className="dot wait" /><span className="grow">Tailscale already serves {t.otherOn443} on this PC. Hearth leaves it alone and cannot use the address while it is there.</span></div>}
      </div>
      <Toggle label="Reachable from the internet" hint="Anyone who knows the address sees the sign-in page, so only your password protects Hearth. Tries are limited: after 5 wrong passwords an address has to wait, longer each time. Turned off, the address no longer works." value={s.funnel} onChange={(v) => void change('funnel', () => api.updateRemote({ funnel: v }))} />
      {s.funnelError && <div className="problem"><span className="grow">{s.funnelError}</span>{s.funnelLink && <button className="btn small" onClick={() => void native.openLink(s.funnelLink)}>Open the link</button>}</div>}
      {LINUX && <p className="small faint">On Linux, Tailscale may need permission for your user once: run <span className="mono">sudo tailscale set --operator=$USER</span> in a terminal.</p>}
    </section>

    <section className="col" aria-label="Addresses">
      <h3>Addresses</h3>
      {s.addresses.length ? <div className="rows">{s.addresses.map((a) => <div key={a.url} className="row"><div className="grow" style={{ minWidth: 0 }}><p className="small dim">{KIND[a.kind]}</p><p className="mono clip" title={a.url}>{a.url}</p><p className="small faint">{a.note}</p></div><Copyable url={a.url} /></div>)}</div>
        : <p className="small dim">{s.enabled ? 'Starting' : 'Turn remote access on to get the addresses.'}</p>}
      {s.running && <p className="small faint">On the phone, open the address in the browser and sign in. To put Hearth on the home screen: in Chrome, the menu and then Add to home screen; in Safari, Share and then Add to Home Screen.</p>}
    </section>

    <section className="col" aria-label="Devices">
      <h3>Devices that are signed in</h3>
      {s.devices.length ? <div className="rows">{s.devices.map((d) => <div key={d.id} className="row"><i className={`dot ${d.online ? 'ok' : ''}`} title={d.online ? 'Connected now' : 'Not connected'} /><div className="grow" style={{ minWidth: 0 }}><p>{d.device}</p><p className="small faint">{d.online ? 'Connected now' : `Last seen ${ago(d.lastSeen)}${ago(d.lastSeen) === 'now' ? '' : ' ago'}`} · from {d.address} · signed in {new Date(d.createdAt).toLocaleDateString()}</p></div>
        <button className="btn small" onClick={() => void change(`revoke${d.id}`, () => api.revokeDevice(d.id))}>Sign out</button></div>)}</div>
        : <p className="small dim">No device has signed in yet. Devices are signed out by themselves after 7 days without use, and after 30 days at the latest.</p>}
    </section>

    <section className="col" aria-label="Check">
      <h3>Check the connection</h3>
      <div><button className="btn small" disabled={busy === 'check'} onClick={async () => { setBusy('check'); setChecks((await attempt(() => api.remoteDiagnose())) ?? null); setBusy(''); }}>{busy === 'check' ? 'Checking' : 'Check now'}</button></div>
      {checks && <div className="rows">{checks.map((c) => <div key={c.name} className="row"><i className={`dot ${c.ok ? 'ok' : 'bad'}`} /><div className="grow"><p>{c.name}</p><p className="small dim" style={{ overflowWrap: 'anywhere' }}>{c.detail}</p></div></div>)}</div>}
    </section>

    <details><summary>How to set it up, step by step</summary><ol className="small dim" style={{ paddingLeft: 20, lineHeight: 1.7 }}>
      <li>Set a password above, and turn on "Allow other devices".</li>
      <li>At home: turn on "In your home network" and open the home address on your phone. Accept the warning of the browser once, after you compared the fingerprint.</li>
      <li>From anywhere: install Tailscale on this PC ({WINDOWS ? 'Windows' : LINUX ? 'Linux' : 'this system'}), sign in with any account, and turn on "Reachable from the internet". The first time, Tailscale asks you to allow Funnel for your network with a link. The phone does not need Tailscale.</li>
      <li>Open the internet address on your phone, sign in, and add Hearth to the home screen.</li>
      <li>Hearth has to stay open on this PC, and the PC must not sleep. Settings of {WINDOWS ? 'Windows, under System, Power' : 'the system'} decide when it sleeps.</li>
    </ol></details>
  </>;
}
