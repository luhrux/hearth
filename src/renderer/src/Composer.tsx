import { ArrowUp, ChevronDown, Cpu, Eye, File as FileIcon, FolderOpen, Hand, Paperclip, ShieldCheck, Square, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { PermissionMode } from '@shared/types';
import { api, baseName, bytes, native, tokens } from './api';
import { attempt, newChat, saveSettings, toast, useStore } from './store';

const MODES: { id: PermissionMode; name: string; hint: string; icon: typeof Hand }[] = [
  { id: 'auto', name: 'Work freely', hint: 'Edits files in the workspace and runs known developer tools. Asks before anything risky.', icon: ShieldCheck },
  { id: 'ask', name: 'Ask before changes', hint: 'Looks around freely, but asks before every change and command.', icon: Hand },
  { id: 'readonly', name: 'Read only', hint: 'Reads and explains. Changes nothing.', icon: Eye },
];

function Menu({ button, title, children }: { button: ReactNode; title: string; children: (close: () => void) => ReactNode }) {
  const [on, setOn] = useState(false); const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!on) return;
    const out = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOn(false); }; const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOn(false); };
    document.addEventListener('mousedown', out); document.addEventListener('keydown', esc); return () => { document.removeEventListener('mousedown', out); document.removeEventListener('keydown', esc); };
  }, [on]);
  return <div className="menu-wrap" ref={ref}><button className="ghost" title={title} aria-label={title} aria-expanded={on} onClick={() => setOn(!on)}>{button}</button>{on && <div className="menu">{children(() => setOn(false))}</div>}</div>;
}

export function Composer() {
  const { current: c, settings, models, usage, runtime } = useStore(); const key = c?.id ?? 'new'; const text = useStore((s) => s.drafts[key] ?? ''); const setText = (v: string) => useStore.setState((s) => ({ drafts: { ...s.drafts, [key]: v } }));
  const [files, setFiles] = useState<string[]>([]); const [drag, setDrag] = useState(false); const [sending, setSending] = useState(false); const area = useRef<HTMLTextAreaElement>(null);
  const busy = c?.status === 'running' || c?.status === 'waiting'; const mode = MODES.find((m) => m.id === (c?.mode ?? settings?.mode)) ?? MODES[0]; const model = c?.model ?? settings?.model ?? '';
  const add = (list: string[]) => setFiles((f) => [...new Set([...f, ...list.filter(Boolean)])].slice(0, 20));
  useLayoutEffect(() => { const a = area.current; if (a) { a.style.height = 'auto'; a.style.height = `${Math.min(260, a.scrollHeight)}px`; } }, [text, key]);
  useEffect(() => { setFiles([]); area.current?.focus(); }, [key]);
  useEffect(() => {
    const idea = (e: Event) => { setText((e as CustomEvent<string>).detail); area.current?.focus(); };
    let depth = 0; const has = (e: DragEvent) => e.dataTransfer?.types.includes('Files');
    const enter = (e: DragEvent) => { if (has(e)) { depth++; setDrag(true); } }; const leave = (e: DragEvent) => { if (has(e) && --depth <= 0) { depth = 0; setDrag(false); } };
    const drop = (e: DragEvent) => { depth = 0; setDrag(false); add([...(e.dataTransfer?.files ?? [])].map(native.pathOf)); };
    window.addEventListener('idea', idea); window.addEventListener('dragenter', enter); window.addEventListener('dragleave', leave); window.addEventListener('drop', drop);
    return () => { window.removeEventListener('idea', idea); window.removeEventListener('dragenter', enter); window.removeEventListener('dragleave', leave); window.removeEventListener('drop', drop); };
  }, [key]);

  const send = async () => {
    const t = text.trim(); if ((!t && !files.length) || busy || sending) return;
    setSending(true);
    try {
      const target = c ?? (await newChat()); if (!target) return;
      useStore.setState({ problem: '' }); await api.sendMessage(target.id, t, files);
      setFiles([]); useStore.setState((s) => ({ drafts: { ...s.drafts, [key]: '', [target.id]: '' } }));
    } catch (e) { toast((e as Error).message, 'error'); } finally { setSending(false); }
  };
  const ratio = usage ? usage.used / usage.limit : 0;
  return (
    <div className="composer-wrap">
      {drag && <div className="drop">Drop files to attach them</div>}
      <div className="composer">
        {files.length > 0 && <div className="chips">{files.map((f) => <span key={f} className="chip" title={f}><FileIcon size={13} /><span className="clip">{baseName(f)}</span><button aria-label={`Remove ${baseName(f)}`} onClick={() => setFiles(files.filter((x) => x !== f))}><X size={13} /></button></span>)}</div>}
        <textarea ref={area} rows={1} value={text} aria-label="Message" placeholder={busy ? 'The assistant is working' : 'Describe what you want done'} onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } }}
          onPaste={(e) => { const p = [...e.clipboardData.files].map(native.pathOf).filter(Boolean); if (p.length) { e.preventDefault(); add(p); } }} />
        <div className="bar">
          <button className="ghost" aria-label="Attach files" title="Attach files" onClick={async () => add(await native.pickFiles())}><Paperclip size={16} /></button>
          <Menu title="What the assistant may do" button={<><mode.icon size={15} />{mode.name}<ChevronDown size={12} /></>}>{(close) => MODES.map((m) => (
            <button key={m.id} className={m.id === mode.id ? 'on' : ''} onClick={() => { close(); if (c) void attempt(() => api.updateConversation(c.id, { mode: m.id })); else void saveSettings({ mode: m.id }); }}><m.icon size={15} /><span><b style={{ fontWeight: 550 }}>{m.name}</b><br /><span className="small dim">{m.hint}</span></span></button>
          ))}</Menu>
          <Menu title="Model" button={<><Cpu size={15} /><span className="clip" style={{ maxWidth: 190 }}>{model}</span><ChevronDown size={12} /></>}>{(close) => <>
            {models.map((m) => <button key={m.name} className={m.name === model ? 'on' : ''} onClick={() => { close(); if (c) void attempt(() => api.updateConversation(c.id, { model: m.name })); else void saveSettings({ model: m.name }); }}><Cpu size={15} /><span>{m.name}<br /><span className="small dim">{m.parameterSize} {m.quantization}, {bytes(m.size)}</span></span></button>)}
            {!models.length && <p className="small dim" style={{ padding: 10 }}>{runtime?.state === 'running' ? 'No models are downloaded yet.' : 'The local AI runtime is not running.'}</p>}
            <button onClick={() => { close(); useStore.setState({ settingsTab: 'models' }); }}><span>Manage models</span></button></>}</Menu>
          {c && <button className="ghost" disabled={busy} title={`Workspace: ${c.workspace}\nClick to choose another folder`} onClick={async () => { const d = await native.pickFolder('Choose the workspace'); if (d) await attempt(() => api.updateConversation(c.id, { workspace: d })); }}><FolderOpen size={15} /><span className="clip" style={{ maxWidth: 110 }}>{baseName(c.workspace)}</span></button>}
          <span className="grow" />
          {usage && <span className="ghost" title={`${usage.used.toLocaleString()} of ${usage.limit.toLocaleString()} tokens in use. Older messages are shortened automatically above ${usage.budget.toLocaleString()}.`}>
            <svg className="ring" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="7.500" stroke="#3d3936" /><circle cx="10" cy="10" r="7.500" stroke={ratio > 0.8 ? '#e3b558' : '#e8834a'} strokeDasharray={`${Math.min(1, ratio) * 47.1} 47.1`} /></svg>{tokens(usage.used)}</span>}
          {busy ? <button className="send stop" aria-label="Stop" title="Stop" onClick={() => void attempt(() => api.stop(c!.id))}><Square size={13} fill="currentColor" /></button>
            : <button className="send" aria-label="Send" title="Send (Enter)" disabled={(!text.trim() && !files.length) || sending} onClick={() => void send()}><ArrowUp size={18} /></button>}
        </div>
      </div>
    </div>
  );
}
