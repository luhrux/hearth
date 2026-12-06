import { ChevronDown, Cpu, Eye, Hand, Rocket, ShieldCheck } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { PermissionMode } from '@shared/types';
import { api, bytes } from './api';
import { Dialog } from './ui';
import { attempt, modelLabel, reportOf, saveSettings, showModels, toast, useStore } from './store';

export const MODES: { id: PermissionMode; name: string; hint: string; icon: typeof Hand }[] = [
  { id: 'auto', name: 'Work freely', hint: 'Edits files in the workspace and runs known developer tools. Asks before anything risky.', icon: ShieldCheck },
  { id: 'full', name: 'Full autonomy', hint: 'Does everything by itself: no questions, no step or time limit. Only what is never allowed stays forbidden.', icon: Rocket },
  { id: 'ask', name: 'Ask before changes', hint: 'Looks around freely, but asks before every change and command.', icon: Hand },
  { id: 'readonly', name: 'Read only', hint: 'Reads and explains. Changes nothing.', icon: Eye },
];

/** The list lies above everything else, so no panel can cut it off. It opens to the side that has room. */
export function Menu({ button, title, down, children }: { button: ReactNode; title: string; down?: boolean; children: (close: () => void) => ReactNode }) {
  const [on, setOn] = useState(false); const [at, setAt] = useState<CSSProperties>({ visibility: 'hidden' }); const ref = useRef<HTMLButtonElement>(null); const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!on || !ref.current || !list.current) return; const r = ref.current.getBoundingClientRect(); const w = list.current.offsetWidth; const h = list.current.offsetHeight; const below = window.innerHeight - r.bottom - 16; const under = down ? below >= h || below > r.top : r.top - 16 < h && below > r.top;
    setAt({ left: Math.max(8, Math.min(r.left, window.innerWidth - w - 8)), maxHeight: Math.min(420, under ? below : r.top - 16), ...(under ? { top: r.bottom + 6 } : { bottom: window.innerHeight - r.top + 6 }) });
  }, [on]);
  useEffect(() => {
    if (!on) return; const close = () => setOn(false);
    const out = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node) && !list.current?.contains(e.target as Node)) close(); };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); close(); ref.current?.focus(); return; } if (e.key === 'Tab') { close(); return; } const d = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0; if (!d) return;
      const all = [...(list.current?.querySelectorAll<HTMLButtonElement>('button') ?? [])]; if (!all.length) return; e.preventDefault(); const i = all.indexOf(document.activeElement as HTMLButtonElement); all[i < 0 ? (d > 0 ? 0 : all.length - 1) : (i + d + all.length) % all.length].focus();
    };
    document.addEventListener('mousedown', out); document.addEventListener('keydown', key, true); window.addEventListener('resize', close); return () => { document.removeEventListener('mousedown', out); document.removeEventListener('keydown', key, true); window.removeEventListener('resize', close); };
  }, [on]);
  return <><button ref={ref} className="ghost" title={title} aria-label={title} aria-haspopup="true" aria-expanded={on} onClick={() => setOn(!on)}>{button}</button>{on && createPortal(<div className="menu" ref={list} style={at}>{children(() => setOn(false))}</div>, document.body)}</>;
}

export async function chooseModel(name: string) {
  const c = useStore.getState().current;
  await attempt(async () => { if (c) await api.updateConversation(c.id, { model: name }); else { const r = await api.useModel(name); useStore.setState({ settings: r.settings }); if (r.contextChanged) toast(`The context was set to ${r.contextChanged.toLocaleString()} tokens so that the model fits.`); } });
}
export function ModelMenu({ down }: { down?: boolean }) {
  const s = useStore(); const model = s.current?.model ?? s.settings?.model ?? '';
  return <Menu down={down} title="Model" button={<><Cpu size={15} /><span className="clip" style={{ maxWidth: 190 }}>{modelLabel(s, model)}</span><ChevronDown size={12} /></>}>{(close) => <>
    {s.models.map((m) => { const r = reportOf(s, m.name); const v = r?.estimate.speed; return <button key={m.name} className={m.name === model ? 'on' : ''} onClick={() => { close(); void chooseModel(m.name); }}><Cpu size={15} /><span>{modelLabel(s, m.name)}<br /><span className="small dim">{[v && `${v.low === v.high ? Math.round(v.low) : `${Math.round(v.low)} to ${Math.round(v.high)}`} tokens per second`, r && !r.model.capabilities.includes('tools') && 'cannot use tools', r?.model.capabilities.includes('vision') && 'sees pictures'].filter(Boolean).join(', ') || [m.parameterSize, m.quantization, m.size && bytes(m.size)].filter(Boolean).join(', ')}</span></span></button>; })}
    {!s.models.length && <p className="small dim" style={{ padding: 10 }}>{s.runtime?.state === 'running' ? 'No models are downloaded yet.' : 'The local AI runtime is not running.'}</p>}
    <hr /><button onClick={() => { close(); showModels(); }}><span>All models and recommendations</span></button></>}</Menu>;
}
export function ModeMenu() {
  const { current: c, settings } = useStore(); const mode = MODES.find((m) => m.id === (c?.mode ?? settings?.mode)) ?? MODES[0]; const [sure, setSure] = useState(false);
  const choose = (id: PermissionMode) => { if (c) void attempt(() => api.updateConversation(c.id, { mode: id })); else void saveSettings({ mode: id }); };
  return <><Menu title="What the assistant may do" button={<><mode.icon size={15} /><span className="wide-only">{mode.name}</span><ChevronDown size={12} /></>}>{(close) => MODES.map((m) => (
    <button key={m.id} className={m.id === mode.id ? 'on' : ''} onClick={() => { close(); if (m.id === 'full' && mode.id !== 'full') setSure(true); else choose(m.id); }}><m.icon size={15} /><span><b style={{ fontWeight: 550 }}>{m.name}</b><br /><span className="small dim">{m.hint}</span></span></button>
  ))}</Menu>
    {sure && <Dialog title="Switch on full autonomy?" onClose={() => setSure(false)}><p className="dim">The assistant then does everything by itself, without asking you first. It can delete files, install software, run downloaded programs and send data to the internet, and it does not stop after a number of steps or minutes. You can still stop it at any time, and the activity log shows everything it did.</p><p className="small dim">Still never done: changing the files of the system or of Hearth itself, formatting drives, switching off protection, and typing passwords into websites.</p><div className="row" style={{ justifyContent: 'flex-end' }}><button className="btn" onClick={() => setSure(false)}>Cancel</button><button className="btn danger" onClick={() => { setSure(false); choose('full'); }}>Switch it on</button></div></Dialog>}</>;
}
