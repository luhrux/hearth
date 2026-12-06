import { useEffect, useState } from 'react';
import type { ServerStatus } from '@shared/types';
import { api, bytes, gib, web } from './api';
import { Meter } from './ui';

const span = (sec: number) => { const d = Math.floor(sec / 86400); const h = Math.floor((sec % 86400) / 3600); const m = Math.floor((sec % 3600) / 60); return d ? `${d} d ${h} h` : h ? `${h} h ${m} min` : `${m} min`; };
const RUNTIME = { running: 'Running', starting: 'Starting', stopped: 'Stopped', missing: 'Not installed', error: 'Has a problem' } as const;

function Tile({ label, value, sub, meter, warn }: { label: string; value: string; sub?: string; meter?: number; warn?: boolean }) {
  return <div className="tile"><span className="small dim">{label}</span><b className="num">{value}</b>{meter !== undefined && <Meter value={meter} warn={warn} />}{sub && <span className="small faint clip" title={sub}>{sub}</span>}</div>;
}

/** The state of the PC, refreshed every few seconds while the page is open. Only numbers and model names. */
export function PcStatus() {
  const [s, setS] = useState<ServerStatus | null>(null); const [error, setError] = useState(''); const [at, setAt] = useState(0);
  useEffect(() => {
    let live = true; const load = () => void api.serverStatus().then((x) => { if (live) { setS(x); setError(''); setAt(Date.now()); } }, (e) => live && setError((e as Error).message));
    load(); const t = setInterval(load, 3000); return () => { live = false; clearInterval(t); };
  }, []);
  if (!s) return <><h2>Your PC</h2><p className="dim">{error || 'Loading'}</p></>;
  const ram = s.ramTotal ? s.ramUsed / s.ramTotal : 0;
  return <><h2>Your PC</h2>
    <p className="dim" role="status"><i className={`dot ${error ? 'bad' : 'ok'}`} style={{ display: 'inline-block', marginRight: 8 }} />{error ? `Not reachable: ${error}` : `Online. Hearth ${s.version} has been running for ${span(s.uptimeSec)}.`}{web && !error && ' You are connected from this device.'}</p>
    <div className="tiles" aria-label="Activity">
      <Tile label="Assistant" value={s.working ? `Working in ${s.working}` : 'Idle'} sub={s.waiting ? `${s.waiting} waiting for you` : 'Nothing waiting for you'} />
      <Tile label="AI runtime" value={RUNTIME[s.runtime]} sub={`${s.installed} model${s.installed === 1 ? '' : 's'} installed`} />
      <Tile label="Other devices" value={`${s.devices} connected`} />
    </div>
    <section className="col"><h3>Models</h3>
      <p className="small dim">Chosen model: <b>{s.model || 'none'}</b></p>
      {s.loaded.length ? <div className="rows">{s.loaded.map((m) => <div key={m.name} className="row"><span className="grow clip">{m.name}</span><span className="small dim num">{m.sizeVram >= m.size * 0.98 ? 'On the graphics card' : m.sizeVram > 0 ? `${Math.round((100 * m.sizeVram) / m.size)}% on the graphics card` : 'On the processor'} · {gib(m.size)} · {m.contextLength.toLocaleString()} tokens of context</span></div>)}</div>
        : <p className="small dim">No model is loaded right now. It is loaded with the next message.</p>}
    </section>
    <section className="col"><h3>Hardware</h3>
      <div className="tiles">
        <Tile label="Processor" value={s.cpuPercent === null ? 'Measuring' : `${s.cpuPercent}%`} meter={(s.cpuPercent ?? 0) / 100} warn={(s.cpuPercent ?? 0) > 90} />
        <Tile label="Memory" value={`${Math.round(ram * 100)}%`} sub={`${gib(s.ramUsed)} of ${gib(s.ramTotal)}`} meter={ram} warn={ram > 0.9} />
        {s.gpus.map((g, i) => { const v = g.vramUsed !== null && g.vramTotal ? g.vramUsed / g.vramTotal : null; return <div key={i} className="tile wide"><span className="small dim clip" title={g.name}>{g.name}</span>
          <div className="two"><div className="col" style={{ gap: 4 }}><span className="small faint">Busy</span><b className="num">{g.utilization === null ? 'Unknown' : `${g.utilization}%`}</b>{g.utilization !== null && <Meter value={g.utilization / 100} />}</div>
            <div className="col" style={{ gap: 4 }}><span className="small faint">Graphics memory</span><b className="num">{v === null ? gib(g.vramTotal) : `${Math.round(v * 100)}%`}</b>{v !== null && <><Meter value={v} warn={v > 0.95} /><span className="small faint">{gib(g.vramUsed!)} of {gib(g.vramTotal)}</span></>}</div></div></div>; })}
        {s.storage.map((d) => <Tile key={d.what} label={`Free for ${d.what.toLowerCase()}`} value={bytes(d.free)} sub={d.total ? `of ${bytes(d.total)}` : undefined} meter={d.total ? 1 - d.free / d.total : undefined} warn={d.total > 0 && d.free < 20e9} />)}
      </div>
    </section>
    <p className="small faint">Refreshed every 3 seconds{at ? `, last at ${new Date(at).toLocaleTimeString()}` : ''}. The names of the PC, its user and its folders are not shown here.</p>
  </>;
}
