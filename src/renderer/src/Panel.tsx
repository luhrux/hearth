import { Circle, CircleCheck, CircleDot, CircleSlash, FolderOpen, PanelRightClose, Square, Undo2 } from 'lucide-react';
import { useState } from 'react';
import type { FileChange } from '@shared/types';
import { api, baseName, native, tokens } from './api';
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
      {newest ? <><span className="plus">+{added}</span><span className="minus">-{removed}</span></> : <span className="faint">undone</span>}
      <button className="ghost" aria-label={`Show ${baseName(file)} in its folder`} title="Show in folder" onClick={() => void native.showPath(file)}><FolderOpen size={13} /></button>
      {newest && <button className="ghost" aria-label={`Undo the last change to ${baseName(file)}`} title={newest.kind === 'created' ? 'Undo: move this new file to the recycle bin' : 'Undo the last change'} onClick={() => void attempt(() => api.revertChange(newest.id))}><Undo2 size={13} /></button>}
      {diff && <Dialog title={baseName(file)} wide onClose={() => setDiff(null)}><p className="small faint">{file}</p><Diff {...diff} /></Dialog>}
    </div>
  );
}

export function Panel() {
  const { current: c, changes, processes, usage, activity, running, output } = useStore(); const [compacting, setCompacting] = useState(false);
  if (!c) return null;
  const done = c.plan.filter((s) => s.status === 'done' || s.status === 'skipped').length; const files = new Map<string, FileChange[]>(); for (const x of changes) files.set(x.path, [...(files.get(x.path) ?? []), x]);
  const busy = c.status === 'running' || c.status === 'waiting'; const live = Object.keys(running).map((id) => output[id]).find(Boolean);
  return (
    <aside className="panel" aria-label="Activity">
      <div className="panel-head" /><div className="panel-body">
        <section className="sec"><h3>Current task<button className="ghost" aria-label="Hide activity" title="Hide activity (Ctrl+J)" onClick={() => useStore.setState({ panel: false })}><PanelRightClose size={15} /></button></h3>
          <div className="row small"><i className={`dot ${c.status === 'running' ? 'run' : c.status === 'waiting' ? 'wait' : c.status === 'interrupted' ? 'bad' : ''}`} /><span className="clip">{c.status === 'waiting' ? 'Waiting for your answer' : busy ? activity || 'Working' : c.status === 'interrupted' ? 'Paused' : 'Nothing running'}</span></div>
          {live && <div className="out" style={{ margin: '8px 0 0', maxHeight: 150 }}>{live.slice(-2000)}</div>}</section>
        <section className="sec"><h3>Plan{c.plan.length > 0 && <span>{done} of {c.plan.length}</span>}</h3>
          {c.plan.length ? <><Meter value={done / c.plan.length} /><div style={{ marginTop: 8 }}>{c.plan.map((s, i) => { const I = ICON[s.status]; return <div key={i} className={`step ${s.status}`}><I size={14} color={s.status === 'in_progress' ? '#e8834a' : undefined} />{s.title}</div>; })}</div></> : <p className="small faint">A plan appears here for work with several steps.</p>}</section>
        <section className="sec"><h3>Files{files.size > 0 && <span>{files.size}</span>}</h3>{files.size ? [...files].map(([f, l]) => <Changed key={f} file={f} list={l} />) : <p className="small faint">Changed files appear here, and each change can be undone.</p>}
          <button className="ghost" style={{ marginTop: 6, marginLeft: -6 }} onClick={() => void attempt(() => native.openFolder(c.workspace))}><FolderOpen size={13} />Open the workspace</button></section>
        {processes.some((p) => p.running) && <section className="sec"><h3>Background programs</h3>{processes.filter((p) => p.running).map((p) => (
          <div key={p.id} className="col" style={{ marginBottom: 10, gap: 4 }}><div className="row"><i className="dot ok" /><span className="mono clip grow" title={p.command}>{p.command}</span><button className="ghost" aria-label="Stop this program" title="Stop" onClick={() => void attempt(() => api.stopProcess(p.id))}><Square size={12} /></button></div><div className="out" style={{ margin: 0, maxHeight: 130 }}>{p.output.slice(-1500) || 'No output yet'}</div></div>))}</section>}
        {usage && <section className="sec"><h3>Context<span>{Math.round((usage.used / usage.limit) * 100)}%</span></h3><Meter value={usage.used / usage.limit} warn={usage.used > usage.budget * 0.9} />
          <p className="small faint" style={{ marginTop: 8 }}>{usage.used.toLocaleString()} of {usage.limit.toLocaleString()} tokens. Instructions {tokens(usage.system + usage.tools)}, messages {tokens(usage.messages)}{usage.summary ? `, summary ${tokens(usage.summary)}` : ''}.</p>
          <p className="small faint">This conversation: {tokens(c.inputTokens)} read, {tokens(c.outputTokens)} written.</p>
          <button className="ghost" style={{ marginLeft: -6 }} disabled={busy || compacting || usage.messages < 1500} onClick={async () => { setCompacting(true); const u = await attempt(() => api.compact(c.id)); if (u) useStore.setState({ usage: u }); setCompacting(false); }}>{compacting ? 'Summarizing' : 'Summarize now to free space'}</button></section>}
      </div>
    </aside>
  );
}
