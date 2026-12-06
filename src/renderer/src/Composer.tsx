import { ArrowUp, Brain, CircleAlert, File as FileIcon, Loader2, Mic as MicIcon, Paperclip, Square, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { isBusy } from '@shared/types';
import { api, baseName, filesOf, native, tokens, web } from './api';
import { useLayout } from './look';
import { chooseModel, ModelMenu, ModeMenu } from './Menus';
import { cancelMic, startMic, stopMic, useMic } from './speech';
import { attempt, newChat, reportOf, saveSettings, showModels, toast, useStore } from './store';

/** Records until it is clicked again, then writes down what was said. Nothing is sent by itself. */
function Mic({ add }: { add: (t: string) => void }) {
  const { state, since } = useMic(); const [, tick] = useState(0); useEffect(() => { if (state !== 'on') return; const t = setInterval(() => tick((n) => n + 1), 500); return () => clearInterval(t); }, [state]); useEffect(() => cancelMic, []);
  if (state === 'writing') return <span className="ghost still"><Loader2 size={15} className="spin" />Writing it down</span>;
  if (state === 'on') { const s = Math.floor((Date.now() - since) / 1000); return <><button className="ghost rec num" aria-label="Finish dictation" title="Finish and write it down" onClick={() => void attempt(stopMic).then((t) => { if (t) add(t); else if (t === '') toast('No speech was recognized.'); })}><Square size={11} fill="currentColor" />{Math.floor(s / 60)}:{String(s % 60).padStart(2, '0')}</button><button className="ghost" aria-label="Cancel dictation" title="Cancel dictation" onClick={cancelMic}><X size={14} /></button></>; }
  return <button className="ghost" aria-label="Dictate" title="Dictate" onClick={() => void attempt(startMic)}><MicIcon size={15} /></button>;
}

export function Composer() {
  const s = useStore(); const { current: c, settings, usage, models, runtime, advice, speech } = s; const layout = useLayout().composer; const [quiet, setQuiet] = useState(''); const key = c?.id ?? 'new'; const text = useStore((s) => s.drafts[key] ?? ''); const setText = (v: string) => useStore.setState((s) => ({ drafts: { ...s.drafts, [key]: v } }));
  const [files, setFiles] = useState<string[]>([]); const [drag, setDrag] = useState(false); const [sending, setSending] = useState(false); const area = useRef<HTMLTextAreaElement>(null);
  const busy = isBusy(c); const model = c?.model ?? settings?.model ?? '';
  const add = (list: string[]) => setFiles((f) => [...new Set([...f, ...list.filter(Boolean)])].slice(0, 20));
  // From a phone, files travel to the PC before they can be attached.
  const [uploading, setUploading] = useState(''); const touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  const attach = async (list: File[]) => {
    if (!list.length) return; if (!web) return add(await filesOf(list));
    setUploading(list.length === 1 ? `Sending ${list[0].name} to your PC` : `Sending ${list.length} files to your PC`);
    try { add(await filesOf(list)); } catch (e) { toast((e as Error).message, 'error'); } finally { setUploading(''); }
  };
  useLayoutEffect(() => { const a = area.current; if (a) { a.style.height = 'auto'; a.style.height = `${Math.min(260, a.scrollHeight)}px`; } }, [text, key]);
  useEffect(() => { setFiles([]); area.current?.focus(); }, [key]);
  useEffect(() => {
    const idea = (e: Event) => { setText((e as CustomEvent<string>).detail); area.current?.focus(); };
    let depth = 0; const has = (e: DragEvent) => e.dataTransfer?.types.includes('Files');
    const enter = (e: DragEvent) => { if (has(e)) { depth++; setDrag(true); } }; const leave = (e: DragEvent) => { if (has(e) && --depth <= 0) { depth = 0; setDrag(false); } };
    const drop = (e: DragEvent) => { depth = 0; setDrag(false); void attach([...(e.dataTransfer?.files ?? [])]); };
    window.addEventListener('idea', idea); window.addEventListener('dragenter', enter); window.addEventListener('dragleave', leave); window.addEventListener('drop', drop);
    return () => { window.removeEventListener('idea', idea); window.removeEventListener('dragenter', enter); window.removeEventListener('dragleave', leave); window.removeEventListener('drop', drop); };
  }, [key]);

  const send = async () => {
    const t = text.trim(); if ((!t && !files.length) || busy || sending || uploading) return;
    setSending(true);
    try {
      const target = c ?? (await newChat()); if (!target) return;
      useStore.setState({ problem: '' }); await api.sendMessage(target.id, t, files);
      setFiles([]); useStore.setState((s) => ({ drafts: { ...s.drafts, [key]: '', [target.id]: '' } }));
    } catch (e) { toast((e as Error).message, 'error'); } finally { setSending(false); }
  };
  const ratio = usage ? usage.used / usage.limit : 0; const r = reportOf(s, model); const thinks = !r || r.model.capabilities.includes('thinking');
  // Weak tool use is the most common reason why work goes wrong, so it is said before the work starts.
  const weak = r && (!r.model.capabilities.includes('tools') ? 'cannot use tools. It can talk, but not work with files or the internet.' : (r.inCatalog || r.qualitySource === 'tests') && r.quality.agent < 45 ? 'often makes mistakes with tools. It is fine for talking, but not for longer work on files.' : '');
  const better = weak ? advice?.models.filter((m) => m.installed && m.model.capabilities.includes('tools') && m.quality.agent >= 45 && m.verdict !== 'no').sort((x, y) => (y.scores.agent ?? 0) - (x.scores.agent ?? 0))[0] : undefined;
  const missing = runtime?.state === 'running' && !models.some((m) => m.name === model);
  const items: Record<string, ReactNode> = {
    attach: <button key="attach" className="ghost" aria-label="Attach files" title="Attach files" onClick={async () => (web ? attach(await web.chooseFiles()) : add(await native.pickFiles()))}><Paperclip size={16} /></button>, mode: <ModeMenu key="mode" />, model: <ModelMenu key="model" />,
    thinking: thinks && <button key="thinking" className={`ghost ${settings?.thinking ? 'on' : ''}`} aria-pressed={!!settings?.thinking} aria-label="Think first" title={settings?.thinking ? 'The model thinks before it answers. Click for quicker answers.' : 'The model answers right away. Click for better results on hard tasks.'} onClick={() => void saveSettings({ thinking: !settings?.thinking })}><Brain size={15} /></button>,
    mic: (settings?.speechUrl || speech?.state === 'ready') && <Mic key="mic" add={(t) => { const now = useStore.getState().drafts[key] ?? ''; setText(now.trim() ? `${now.trimEnd()} ${t}` : t); area.current?.focus(); }} />,
    context: usage && <span key="context" className="ghost still num" title={`${usage.used.toLocaleString()} of ${usage.limit.toLocaleString()} tokens in use. Older messages are shortened automatically above ${usage.budget.toLocaleString()}.`}>
      <svg className="ring" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="7.500" stroke="var(--line2)" /><circle cx="10" cy="10" r="7.500" stroke={ratio > 0.8 ? 'var(--warn)' : 'var(--accent)'} strokeDasharray={`${Math.min(1, ratio) * 47.1} 47.1`} /></svg>{tokens(usage.used)}</span>,
  };
  return (
    <div className="composer-wrap">
      {drag && <div className="drop">Drop files to attach them</div>}
      {missing ? <div className="hint"><CircleAlert size={14} /><span className="grow">{model ? `${model} is not installed.` : 'No model is chosen yet.'}</span><button className="btn small" onClick={() => showModels()}>Choose a model</button></div>
        : weak && quiet !== model && !busy && <div className="hint"><CircleAlert size={14} /><span className="grow">{r!.model.label} {weak}</span>{better ? <button className="btn small" onClick={() => void chooseModel(better.model.name)}>Use {better.model.label}</button> : <button className="btn small" onClick={() => showModels()}>See better models</button>}<button className="ghost" aria-label="Hide this hint" onClick={() => setQuiet(model)}><X size={14} /></button></div>}
      <div className="composer">
        {uploading && <div className="chips"><span className="chip" role="status"><Loader2 size={13} className="spin" />{uploading}</span></div>}
        {files.length > 0 && <div className="chips">{files.map((f) => <span key={f} className="chip" title={f}><FileIcon size={13} /><span className="clip">{baseName(f)}</span><button aria-label={`Remove ${baseName(f)}`} onClick={() => setFiles(files.filter((x) => x !== f))}><X size={13} /></button></span>)}</div>}
        <textarea ref={area} rows={1} value={text} aria-label="Message" placeholder={c?.status === 'paused' ? 'Paused' : busy ? 'The assistant is working' : 'Describe what you want done'} onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !touch && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } }}
          onPaste={(e) => { const f = [...e.clipboardData.files]; if (f.length && (web || f.some((x) => native.pathOf(x)))) { e.preventDefault(); void attach(f); } }} />
        <div className="bar">
          {layout.order.filter((x) => !layout.hidden.includes(x) && x !== 'context').map((x) => items[x])}
          <span className="grow" />{!layout.hidden.includes('context') && items.context}
          {busy ? <button className="send stop" aria-label="Stop" title="Stop" onClick={() => void attempt(() => api.stop(c!.id))}><Square size={13} fill="currentColor" /></button>
            : <button className="send" aria-label="Send" title="Send (Enter)" disabled={(!text.trim() && !files.length) || sending || !!uploading} onClick={() => void send()}><ArrowUp size={18} /></button>}
        </div>
      </div>
    </div>
  );
}
