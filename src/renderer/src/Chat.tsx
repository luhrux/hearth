import { ArrowDown, Check, ChevronDown, ChevronRight, CircleAlert, Copy, File as FileIcon, Globe, Image as ImageIcon, Loader2, PanelLeft, PanelRight, Pencil, Play, RefreshCw, Star, X } from 'lucide-react';
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Message, PermissionRequest, QuestionRequest, ToolCall } from '@shared/types';
import { api, native, tokens } from './api';
import { Logo } from './App';
import { Composer } from './Composer';
import { Markdown } from './Markdown';
import { attempt, reloadCurrent, useStore } from './store';

const arg = (c: ToolCall, k: string) => String(c.args[k] ?? '');
function label(c: ToolCall): string {
  switch (c.name) {
    case 'list_dir': return `Listed ${arg(c, 'path') || 'the workspace'}`;
    case 'read_file': case 'read_document': return `Read ${arg(c, 'path')}`;
    case 'write_file': return `Wrote ${arg(c, 'path')}`;
    case 'edit_file': return `Edited ${arg(c, 'path')}`;
    case 'search_files': return `Searched for ${arg(c, 'pattern') || arg(c, 'glob')}`;
    case 'manage_path': return `${{ mkdir: 'Created folder', move: 'Moved', copy: 'Copied', delete: 'Deleted' }[arg(c, 'action')] ?? arg(c, 'action')} ${arg(c, 'path')}`;
    case 'project_overview': return 'Looked over the project';
    case 'run_command': return arg(c, 'command').split('\n')[0];
    case 'process': return `Background process: ${arg(c, 'action')}`;
    case 'web_search': return `Searched the web for "${arg(c, 'query')}"`;
    case 'web_fetch': return `Read ${arg(c, 'url')}`;
    case 'browser': return `Browser: ${arg(c, 'action')} ${arg(c, 'url') || arg(c, 'text')}`;
    case 'update_plan': return 'Updated the plan';
    case 'ask_user': return 'Asked you a question';
    case 'remember': return `Remembered: ${arg(c, 'content')}`;
    case 'recall': return `Looked up memories about ${arg(c, 'query')}`;
    default: return c.name;
  }
}
function input(c: ToolCall) {
  if (c.name === 'run_command') return arg(c, 'command');
  if (c.name === 'write_file') return arg(c, 'content');
  if (c.name === 'edit_file') return `${arg(c, 'old_text').split('\n').map((l) => `- ${l}`).join('\n')}\n${arg(c, 'new_text').split('\n').map((l) => `+ ${l}`).join('\n')}`;
  return JSON.stringify(c.args, null, 2);
}

const Tool = memo(({ call, result, title, live }: { call: ToolCall; result?: Message; title?: string; live?: string }) => {
  const [openState, setOpen] = useState<boolean | null>(null); const running = title !== undefined; const isOpen = openState ?? (running && !!live);
  const box = useRef<HTMLDivElement>(null); useEffect(() => { if (box.current && running) box.current.scrollTop = box.current.scrollHeight; }, [live]);
  return (
    <div className="tool">
      <button onClick={() => setOpen(!isOpen)} aria-expanded={isOpen}>
        {running ? <Loader2 size={14} className="spin" /> : result ? (result.meta.ok ? <Check size={14} className="ic-ok" /> : <X size={14} className="ic-bad" />) : <span style={{ width: 14 }} />}
        <span className={`grow clip name ${call.name === 'run_command' ? 'mono' : ''}`}>{running && title ? title : label(call)}</span>
        <span className="small faint">{result?.meta.summary}</span>{isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
      </button>
      {isOpen && <>{Object.keys(call.args).length > 0 && !(running && live) && <div className="out">{input(call).slice(0, 20000)}</div>}{(result || live) && <div className="out" ref={box}>{result ? result.content : live}</div>}</>}
    </div>
  );
});

function Thinking({ text, active }: { text: string; active?: boolean }) {
  const [isOpen, setOpen] = useState(false); const ref = useRef<HTMLDivElement>(null); useEffect(() => { if (active && ref.current) ref.current.scrollTop = ref.current.scrollHeight; }, [text]);
  return <div className="think"><button onClick={() => setOpen(!isOpen)} aria-expanded={isOpen}>{isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}{active ? 'Thinking' : 'Thought process'}</button>{isOpen && <div className="body" ref={ref}>{text}</div>}</div>;
}

const UserMessage = memo(({ m, busy }: { m: Message; busy: boolean }) => {
  const [edit, setEdit] = useState<string | null>(null);
  const save = async () => { const t = edit!; setEdit(null); await attempt(() => api.editMessage(m.conversationId, m.id, t)); await reloadCurrent(); };
  if (edit !== null) return (
    <div className="msg-user" style={{ width: '86%' }}><textarea autoFocus rows={Math.min(12, edit.split('\n').length + 1)} value={edit} aria-label="Edit message" onChange={(e) => setEdit(e.target.value)} />
      <div className="row"><span className="small faint">Later messages are replaced. Files stay as they are.</span><button className="btn small" onClick={() => setEdit(null)}>Cancel</button><button className="btn small primary" disabled={!edit.trim()} onClick={() => void save()}>Send again</button></div></div>
  );
  return (
    <div className="msg-user">
      {m.attachments.length > 0 && <div className="chips">{m.attachments.map((a) => <span key={a.path} className="chip" title={a.path}>{a.kind === 'image' ? <ImageIcon size={13} /> : <FileIcon size={13} />}<span className="clip">{a.name}</span></span>)}</div>}
      {m.content && <div className="bubble">{m.content}</div>}
      <div className="acts"><button className="ghost" aria-label="Copy message" title="Copy" onClick={() => void native.copy(m.content)}><Copy size={13} /></button><button className="ghost" disabled={busy} aria-label="Edit message" title="Edit" onClick={() => setEdit(m.content)}><Pencil size={13} /></button></div>
    </div>
  );
});

const AiMessage = memo(({ m, results, running, output, last, busy }: { m: Message; results: Map<string, Message>; running: Record<string, string>; output: Record<string, string>; last: boolean; busy: boolean }) => (
  <div className={`msg-ai ${last ? 'last' : ''} ${m.content ? '' : 'compact'}`}>
    {m.thinking && <Thinking text={m.thinking} />}
    {m.content && <Markdown text={m.content} />}
    {m.meta.stopped && <p className="small faint">Stopped by you.</p>}
    {m.toolCalls.length > 0 && <div className="tools-box">{m.toolCalls.map((c) => <Tool key={c.id} call={c} result={results.get(c.id)} title={running[c.id]} live={output[c.id]} />)}</div>}
    {m.content && !m.toolCalls.length && (
      <div className="acts">
        <button className="ghost" aria-label="Copy answer" title="Copy" onClick={() => void native.copy(m.content)}><Copy size={13} /></button>
        {last && <button className="ghost" disabled={busy} aria-label="Answer again" title="Answer again" onClick={async () => { await attempt(() => api.regenerate(m.conversationId)); await reloadCurrent(); }}><RefreshCw size={13} /></button>}
        {!!m.meta.outputTokens && <span className="small faint" title={`${m.meta.model}, ${m.meta.promptTokens} tokens read`}>{tokens(m.meta.outputTokens)} tokens, {Math.round(m.meta.tokensPerSecond ?? 0)} per second</span>}
      </div>
    )}
  </div>
));

function Permission({ r }: { r: PermissionRequest }) {
  const [note, setNote] = useState(''); const answer = (allow: boolean, always = false) => void attempt(() => api.answerPermission(r.id, { allow, always, note: note.trim() || undefined }));
  return (
    <div className={`ask ${r.risk}`} role="alertdialog" aria-label={r.title}>
      <h3>{r.title}</h3><div className="detail">{r.detail}</div><ul>{r.reasons.map((x) => <li key={x}>{x}</li>)}</ul>
      <input aria-label="Note for the assistant" placeholder="Optional: tell the assistant what to do instead" value={note} onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && note.trim()) answer(false); }} />
      <div className="row wrap"><button className={`btn ${r.risk === 'danger' ? 'danger' : 'primary'}`} onClick={() => answer(true)}>Allow once</button>{r.rule && <button className="btn" onClick={() => answer(true, true)}>Allow in this conversation</button>}<button className="btn" onClick={() => answer(false)}>Don't allow</button></div>
    </div>
  );
}

function Questions({ r }: { r: QuestionRequest }) {
  const [a, setA] = useState<string[]>(r.questions.map(() => '')); const put = (i: number, v: string) => setA((x) => x.map((y, k) => (k === i ? v : y)));
  return (
    <form className="ask" onSubmit={(e) => { e.preventDefault(); void attempt(() => api.answerQuestions(r.id, a)); }}>
      {r.questions.map((q, i) => (
        <div className="col" key={i}><h3>{q.question}</h3>{q.options.length > 0 && <div className="opts">{q.options.map((o) => <button type="button" key={o} aria-pressed={a[i] === o} className={`opt ${a[i] === o ? 'on' : ''}`} onClick={() => put(i, a[i] === o ? '' : o)}>{o}</button>)}</div>}
          <input aria-label={q.question} placeholder={q.options.length ? 'Or write your own answer' : 'Your answer'} value={q.options.includes(a[i]) ? '' : a[i]} onChange={(e) => put(i, e.target.value)} /></div>
      ))}
      <div className="row"><button className="btn primary" type="submit">{a.some((x) => x.trim()) ? 'Send answers' : 'You decide'}</button></div>
    </form>
  );
}

const IDEAS = [['Build something', 'Create a small Windows tool that shows my CPU and memory use in a clean window.'], ['Fix a project', 'Look at the project in my workspace, run its tests and fix what is broken.'], ['Make a website', 'Build a dark, modern portfolio website with React and TypeScript, and test it in the browser.'], ['Research', 'Research how Windows handles HDR on external monitors and write a short report with sources.']];

export function Chat() {
  const s = useStore(); const { current: c, messages, live } = s; const scroller = useRef<HTMLDivElement>(null); const stick = useRef(true); const [away, setAway] = useState(false); const [shown, setShown] = useState(120);
  const busy = c?.status === 'running' || c?.status === 'waiting';
  const results = useMemo(() => new Map(messages.filter((m) => m.role === 'tool').map((m) => [m.toolCallId!, m])), [messages]);
  const visible = useMemo(() => messages.filter((m) => m.role !== 'tool'), [messages]); const lastAi = visible.findLast((m) => m.role === 'assistant')?.id;
  useEffect(() => { stick.current = true; setShown(120); }, [c?.id]);
  useLayoutEffect(() => { const e = scroller.current; if (e && stick.current) e.scrollTop = e.scrollHeight; }, [messages, live, s.output, s.permissions, s.questions, s.problem, c?.id]);
  const onScroll = () => { const e = scroller.current!; const far = e.scrollHeight - e.scrollTop - e.clientHeight; stick.current = far < 60; setAway(far > 300); };
  return (
    <main className="main">
      <header className="head">
        {!s.sidebar && <button className="ghost" aria-label="Show sidebar" title="Show sidebar (Ctrl+B)" onClick={() => useStore.setState({ sidebar: true })}><PanelLeft size={16} /></button>}
        {c && <><span className="clip title">{c.title}</span><button className={`ghost ${c.favorite ? 'on' : ''}`} aria-label="Favorite" title="Favorite" onClick={() => void attempt(() => api.updateConversation(c.id, { favorite: !c.favorite }))}><Star size={14} fill={c.favorite ? 'currentColor' : 'none'} /></button></>}
        <span className="grow" />
        {s.hosts.length > 0 && <span className="chip" title={`Websites contacted in this conversation:\n${s.hosts.join('\n')}`}><Globe size={13} />{s.hosts.length}</span>}
        {c && !s.panel && <button className="ghost" aria-label="Show activity" title="Show activity (Ctrl+J)" onClick={() => useStore.setState({ panel: true })}><PanelRight size={16} /></button>}
      </header>
      {!visible.length && !live ? (
        <div className="grow" style={{ minHeight: 0, overflowY: 'auto' }}><div className="welcome">
          <Logo size={42} /><h1>{s.settings?.userName ? `What shall we make, ${s.settings.userName}?` : 'What shall we make?'}</h1>
          <div className="ideas">{IDEAS.map(([t, text]) => <button key={t} className="idea" onClick={() => window.dispatchEvent(new CustomEvent('idea', { detail: text }))}><b>{t}</b>{text}</button>)}</div>
        </div></div>
      ) : (
        <div className="scroll" ref={scroller} onScroll={onScroll}><div className="thread">
          {visible.length > shown && <button className="btn small" style={{ alignSelf: 'center' }} onClick={() => setShown(shown + 200)}>Show earlier messages</button>}
          {visible.slice(-shown).map((m) => (m.role === 'user' ? <UserMessage key={m.id} m={m} busy={busy} /> : <AiMessage key={m.id} m={m} results={results} running={m.id === lastAi ? s.running : NONE} output={m.id === lastAi ? s.output : NONE} last={m.id === lastAi && !live} busy={busy} />))}
          {live && <div className="msg-ai">{live.thinking && <Thinking text={live.thinking} active={!live.content} />}{live.content && <Markdown text={live.content} plain />}</div>}
          {s.permissions.map((r) => <Permission key={r.id} r={r} />)}{s.questions.map((r) => <Questions key={r.id} r={r} />)}
          {c?.status === 'running' && <div className="working" aria-live="polite"><Loader2 size={15} className="spin" /><span className="clip">{s.activity || 'Working'}</span></div>}
          {c?.status === 'interrupted' && <div className="problem"><CircleAlert size={16} /><span className="grow">{s.problem || 'This task was interrupted.'}</span><button className="btn small" onClick={() => { useStore.setState({ problem: '' }); void attempt(() => api.resume(c.id)); }}><Play size={13} />Continue</button></div>}
        </div></div>
      )}
      {away && <button className="btn small" style={{ position: 'absolute', bottom: 150, left: '50%', transform: 'translateX(-50%)', zIndex: 5 }} onClick={() => { scroller.current!.scrollTo({ top: scroller.current!.scrollHeight, behavior: 'smooth' }); }}><ArrowDown size={14} />Latest</button>}
      <Composer />
    </main>
  );
}
const NONE = {};
