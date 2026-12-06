import { Circle, CircleCheck, CircleDot, CircleSlash, FolderOpen, PanelRightClose, Pause, Play, Square, Undo2 } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { isBusy, type FileChange, type HardwareStatus } from '@shared/types';
import { api, baseName, gib, native, tokens } from './api';
import { pause, toggleSide } from './commands';
import { useLayout } from './look';
import { attempt, useStore } from './store';
import { Dialog, Meter } from './ui';

const ICON = { pending: Circle, in_progress: CircleDot, done: CircleCheck, skipped: CircleSlash };

/** Marks lines that exist on only one side. Good enough to see what changed in a file. */
function Diff({ before, after }: { before: string; after: string }) {
  const a = before.split('\n'); const b = after.split('\n'); const inA = new Set(a); const inB = new Set(b);
  const side = (lines: string[], other: Set<string>, cls: string) => <pre>{lines.slice(0, 4000).map((l, i) => <div key={i} className={other.has(l) ? '' : cls}>{l || ' '}</div>)}</pre>;
  return <div className="diff"><div><p className="small dim">Before</p>{side(a, inB, 'd')}</div><div><p className="small dim">Now</p>{side(b, inA, 'a')}</div></div>;
}

function Changed({ file, list }: { file: string; list: FileChange[] }) {
  const [diff, setDiff] = useState<{ before: string; after: string } | null>(null); const active = list.filter((c) => !c.reverted); const newest = active.at(-1);
  const added = active.reduce((n, c) => n + c.added, 0); const removed = active.reduce((n, c) => n + c.removed, 0);
  return (
    <div className={`file ${!newest || newest.kind === 'deleted' ? 'gone' : ''}`}>
      <button className="clip grow" title={file} onClick={async () => { const d = await attempt(() => api.changeDiff((active[0] ?? list[0]).id)); if (d) setDiff(d); }}>{baseName(file)}</button>
      {newest ? (added || removed) > 0 && <><span className="plus">+{added}</span><span className="minus">-{removed}</span></> : <span className="faint">undone</span>}
      <button className="ghost" aria-label={`Show ${baseName(file)} in its folder`} title="Show in folder" onClick={() => void attempt(() => native.showPath(file))}><FolderOpen size={13} /></button>
      {newest && <button className="ghost" aria-label={`Undo the last change to ${baseName(file)}`} title={newest.kind === 'created' ? 'Undo: move this new file to the recycle bin' : 'Undo the last change'} onClick={() => void attempt(() => api.revertChange(newest.id))}><Undo2 size={13} /></button>}
      {diff && <Dialog title={baseName(file)} wide onClose={() => setDiff(null)}><p className="small faint">{file}</p><Diff {...diff} /></Dialog>}
    </div>
  );
}

export function Panel() {
  const { current: c, changes, processes, usage, activity, running, output, pausing } = useStore(); const layout = useLayout().panel; const [compacting, setCompacting] = useState(false);
  if (!c) return null;
  const done = c.plan.filter((s) => s.status === 'done' || s.status === 'skipped').length; const files = new Map<string, FileChange[]>(); for (const x of changes) files.set(x.path, [...(files.get(x.path) ?? []), x]);
  const busy = isBusy(c); const live = Object.keys(running).map((id) => output[id]).find(Boolean);
  const sections: Record<string, ReactNode> = {
        task: <section className="sec" key="task"><h3>Current task</h3>
          <div className="row small"><i className={`dot ${c.status === 'running' ? 'run' : c.status === 'waiting' ? 'wait' : c.status === 'interrupted' ? 'bad' : ''}`} /><span className="clip grow">{c.status === 'waiting' ? 'Waiting for your answer' : c.status === 'paused' ? 'Paused' : pausing ? 'Pauses after this step' : busy ? activity || 'Working' : c.status === 'interrupted' ? 'Not finished' : 'Nothing running'}</span>
            {(c.status === 'running' || c.status === 'paused') && <button className="ghost" disabled={pausing} aria-label={c.status === 'paused' ? 'Go on' : 'Pause'} title={c.status === 'paused' ? 'Go on' : 'Pause before the next step'} onClick={() => void pause()}>{c.status === 'paused' ? <Play size={14} /> : <Pause size={14} />}</button>}{busy && <button className="ghost" aria-label="Stop the task" title="Stop" onClick={() => void attempt(() => api.stop(c.id))}><Square size={13} /></button>}</div>
          {live && <div className="out" style={{ margin: '8px 0 0', maxHeight: 150 }}>{live.slice(-2000)}</div>}</section>,
        plan: <section className="sec" key="plan"><h3>Plan{c.plan.length > 0 && <span>{done} of {c.plan.length}</span>}</h3>
          {c.plan.length ? <><Meter value={done / c.plan.length} /><div style={{ marginTop: 8 }}>{c.plan.map((s, i) => { const I = ICON[s.status]; return <div key={i} className={`step ${s.status}`}><I size={14} color={s.status === 'in_progress' ? "var(--accent)" : undefined} />{s.title}</div>; })}</div></> : <p className="small faint">A plan appears here for work with several steps.</p>}</section>,
        files: <section className="sec" key="files"><h3>Files{files.size > 0 && <span>{files.size}</span>}</h3>{files.size ? [...files].map(([f, l]) => <Changed key={f} file={f} list={l} />) : <p className="small faint">Changed files appear here, and each change can be undone.</p>}
          <button className="ghost" style={{ marginTop: 6, marginLeft: -6 }} onClick={() => void attempt(() => native.openFolder(c.workspace))}><FolderOpen size={13} />Open the workspace</button></section>,
        processes: processes.some((p) => p.running) && <section className="sec" key="processes"><h3>Background programs</h3>{processes.filter((p) => p.running).map((p) => (
          <div key={p.id} className="col" style={{ marginBottom: 10, gap: 4 }}><div className="row"><i className="dot ok" /><span className="mono clip grow" title={p.command}>{p.command}</span><button className="ghost" aria-label="Stop this program" title="Stop" onClick={() => void attempt(() => api.stopProcess(p.id))}><Square size={12} /></button></div><div className="out" style={{ margin: 0, maxHeight: 130 }}>{p.output.slice(-1500) || 'No output yet'}</div></div>))}</section>,
        context: usage && <section className="sec" key="context"><h3>Context<span>{Math.round((usage.used / usage.limit) * 100)}%</span></h3><Meter value={usage.used / usage.limit} warn={usage.used > usage.budget * 0.9} />
          <p className="small faint" style={{ marginTop: 8 }}>{usage.used.toLocaleString()} of {usage.limit.toLocaleString()} tokens. Instructions {tokens(usage.system + usage.tools)}, messages {tokens(usage.messages)}{usage.summary ? `, summary ${tokens(usage.summary)}` : ''}.</p>
          <p className="small faint">This conversation: {tokens(c.inputTokens)} read, {tokens(c.outputTokens)} written.</p>
          <button className="ghost" style={{ marginLeft: -6 }} disabled={busy || compacting || usage.messages < 1500} onClick={async () => { setCompacting(true); const u = await attempt(() => api.compact(c.id)); if (u) useStore.setState({ usage: u }); setCompacting(false); }}>{compacting ? 'Summarizing' : 'Summarize now to free space'}</button></section>, hardware: <Computer key="hardware" />,
  };
  return (
    <aside className="panel" aria-label="Activity"><div className="panel-head"><h2>Activity</h2><button className="ghost" aria-label="Hide activity" title="Hide activity" onClick={() => toggleSide('panel')}><PanelRightClose size={15} /></button></div>
      <div className="panel-body">{layout.order.filter((k) => !layout.hidden.includes(k)).map((k) => sections[k])}</div></aside>
  );
}

/** Asks for values only while the section is on screen and the window is in front. */
function Computer() {
  const [h, setH] = useState<HardwareStatus | null>(null);
  useEffect(() => { let on = true; const tick = async () => { if (document.hidden) return; const x = await api.hardware().catch(() => null); if (on && x) setH(x); }; void tick(); const t = setInterval(() => void tick(), 3000); return () => { on = false; clearInterval(t); }; }, []);
  return <section className="sec"><h3>Computer</h3>{!h ? <p className="small faint">Reading</p> : <div className="col" style={{ gap: 12 }}>
    {h.gpus.filter((g) => g.vramUsed !== null && g.vramTotal > 0).map((g, i) => <div key={i} className="col" style={{ gap: 5 }}><Meter value={g.vramUsed! / g.vramTotal} warn={g.vramUsed! / g.vramTotal > 0.95} /><span className="small faint num">{g.name}: {gib(g.vramUsed!)} of {gib(g.vramTotal)}{g.utilization !== null && `, ${g.utilization}% busy`}{g.temperature !== null && `, ${Math.round(g.temperature)} °C`}</span></div>)}
    <div className="col" style={{ gap: 5 }}><Meter value={1 - h.ramFree / h.ramTotal} warn={h.ramFree / h.ramTotal < 0.07} /><span className="small faint num">Memory: {gib(h.ramTotal - h.ramFree)} of {gib(h.ramTotal)}</span></div>
    {h.loaded.map((m) => <p key={m.name} className="small faint">{m.name} is loaded, {Math.round((100 * m.sizeVram) / m.size)}% on the graphics card</p>)}</div>}</section>;
}
