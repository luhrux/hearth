import { ArrowDown, Check, ChevronDown, ChevronRight, ChevronUp, CircleAlert, Copy, File as FileIcon, FolderOpen, GitBranch, Globe, Image as ImageIcon, Loader2, PanelLeft, PanelRight, Pencil, Play, RefreshCw, Search, Square, Star, Volume2, X } from 'lucide-react';
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { isBusy, type Attachment, type Message, type PermissionRequest, type QuestionRequest, type ToolCall } from '@shared/types';
import { api, baseName, native, SYSTEM, tokens } from './api';
import { Logo } from './App';
import { sides, toggleSide } from './commands';
import { Composer } from './Composer';
import { useLayout, useLook, useTheme } from './look';
import { Markdown } from './Markdown';
import { ModelMenu } from './Menus';
import { read, stopReading, useVoice } from './speech';
import { attempt, open, reloadCurrent, useStore } from './store';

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
    case 'search_project': return `Looked in the project for "${arg(c, 'query')}"`;
    case 'create_document': return `Created ${arg(c, 'path')}`;
    case 'edit_document': return `Changed ${arg(c, 'path')}`;
    case 'view_image': return `Looked at ${arg(c, 'path')}`;
    case 'read_text_in_image': return `Read the text in ${arg(c, 'path')}`;
    case 'schedule': return arg(c, 'action') === 'add' ? `Scheduled: ${arg(c, 'text')}` : arg(c, 'action') === 'remove' ? 'Removed a schedule' : 'Looked at the schedules';
    case 'create_chart': return `Drew a chart: ${arg(c, 'title') || arg(c, 'path')}`;
    case 'clipboard': return arg(c, 'action') === 'write' ? 'Copied text for you' : 'Read the clipboard';
    case 'screenshot': return 'Looked at your screen';
    case 'generate_image': return `Made a picture: ${arg(c, 'prompt')}`;
    case 'transcribe_audio': return `Wrote down what is said in ${arg(c, 'path')}`;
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

/** Pictures of a message. A click shows the file in its folder. */
function Pictures({ m }: { m: Message }) {
  const [list, setList] = useState<{ a: Attachment; src: string }[]>([]);
  useEffect(() => { let on = true; void Promise.all(m.attachments.map(async (a, i) => (a.kind === 'image' ? { a, src: await api.messagePicture(m.conversationId, m.id, i).catch(() => null) } : null))).then((l) => { if (on) setList(l.filter((x): x is { a: Attachment; src: string } => !!x?.src)); }); return () => { on = false; }; }, [m.id]);
  return list.length > 0 && <div className="pictures">{list.map(({ a, src }) => <button key={a.path} title={`Show ${a.name} in its folder`} onClick={() => void attempt(() => native.showPath(a.path))}><img src={src} alt={a.name} /></button>)}</div>;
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
      {result && result.attachments.length > 0 && <Pictures m={result} />}
    </div>
  );
});

/** A group of tool calls. Folded to one line when the theme says so, but never while something runs or after a failure. */
function Tools({ calls, results, running, output }: { calls: ToolCall[]; results: Map<string, Message>; running: Record<string, string>; output: Record<string, string> }) {
  const style = useTheme().tools; const [isOpen, setOpen] = useState(false); const active = calls.some((c) => running[c.id] !== undefined); const bad = calls.filter((c) => results.get(c.id)?.meta.ok === false).length; const fold = style === 'folded' && !active;
  const list = <div className="tools-box">{calls.map((c) => <Tool key={c.id} call={c} result={results.get(c.id)} title={running[c.id]} live={output[c.id]} />)}</div>; if (!fold) return list;
  return <div className="think"><button onClick={() => setOpen(!isOpen)} aria-expanded={isOpen}>{isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}{calls.length === 1 ? label(calls[0]).slice(0, 90) : `${calls.length} actions`}{bad > 0 && <span style={{ color: 'var(--bad)' }}>{bad} failed</span>}</button>{isOpen && list}</div>;
}

function Thinking({ text, active }: { text: string; active?: boolean }) {
  const way = useLayout().thinking; const [own, setOpen] = useState<boolean | null>(null); const isOpen = own ?? way === 'open'; const ref = useRef<HTMLDivElement>(null); useEffect(() => { if (active && ref.current) ref.current.scrollTop = ref.current.scrollHeight; }, [text]);
  if (way === 'hidden') return null;
  return <div className="think"><button onClick={() => setOpen(!isOpen)} aria-expanded={isOpen}>{isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}{active ? 'Thinking' : 'Thought process'}</button>{isOpen && <div className="body" ref={ref}>{text}</div>}</div>;
}

const UserMessage = memo(({ m, busy }: { m: Message; busy: boolean }) => {
  const [edit, setEdit] = useState<string | null>(null);
  const save = async () => { const t = edit!; setEdit(null); await attempt(() => api.editMessage(m.conversationId, m.id, t)); await reloadCurrent(); };
  const inBranch = async () => { const t = edit!; const c = await attempt(() => api.branchConversation(m.conversationId, m.id, t)); if (c) { setEdit(null); await open(c.id); } };
  if (edit !== null) return (
    <div id={`msg-${m.id}`} className="msg-user" style={{ width: '86%' }}><textarea autoFocus rows={Math.min(12, edit.split('\n').length + 1)} value={edit} aria-label="Edit message" onChange={(e) => setEdit(e.target.value)} />
      <div className="row wrap" style={{ justifyContent: 'flex-end' }}><span className="small faint">Sending again replaces the later messages. A branch keeps them.</span><button className="btn small" onClick={() => setEdit(null)}>Cancel</button><button className="btn small" disabled={!edit.trim()} onClick={() => void inBranch()}><GitBranch size={13} />Send in a branch</button><button className="btn small primary" disabled={!edit.trim()} onClick={() => void save()}>Send again</button></div></div>
  );
  return (
    <div id={`msg-${m.id}`} className="msg-user">
      {m.attachments.some((a) => a.kind === 'image') && <Pictures m={m} />}
      {m.attachments.length > 0 && <div className="chips">{m.attachments.map((a) => <span key={a.path} className="chip" title={a.path}>{a.kind === 'image' ? <ImageIcon size={13} /> : <FileIcon size={13} />}<span className="clip">{a.name}</span></span>)}</div>}
      {m.content && <div className="bubble">{m.content}</div>}
      <div className="acts"><button className="ghost" aria-label="Copy message" title="Copy" onClick={() => void native.copy(m.content)}><Copy size={13} /></button><button className="ghost" disabled={busy} aria-label="Edit message" title="Edit" onClick={() => setEdit(m.content)}><Pencil size={13} /></button></div>
    </div>
  );
});

function ReadAloud({ m }: { m: Message }) {
  const on = useVoice((s) => s.reading === m.id); const any = useVoice((s) => s.voices.length > 0); if (!any) return null; const name = on ? 'Stop reading' : 'Read aloud';
  return <button className="ghost" aria-label={name} title={name} aria-pressed={on} onClick={() => (on ? stopReading() : read(m.id, m.content))}>{on ? <Square size={12} fill="currentColor" /> : <Volume2 size={14} />}</button>;
}
const branch = async (m: Message) => { const c = await attempt(() => api.branchConversation(m.conversationId, m.id)); if (c) await open(c.id); };
const AiMessage = memo(({ m, results, running, output, last, busy, stats }: { stats: boolean; m: Message; results: Map<string, Message>; running: Record<string, string>; output: Record<string, string>; last: boolean; busy: boolean }) => (
  <div id={`msg-${m.id}`} className={`msg-ai ${last ? 'last' : ''} ${m.content ? '' : 'compact'}`}>
    {m.thinking && <Thinking text={m.thinking} />}
    {m.content && <Markdown text={m.content} />}
    {m.meta.stopped && <p className="small faint">Stopped by you.</p>}
    {m.toolCalls.length > 0 && <Tools calls={m.toolCalls} results={results} running={running} output={output} />}
    {m.content && !m.toolCalls.length && (
      <div className={`acts ${stats ? 'stay' : ''}`}>
        <button className="ghost" aria-label="Copy answer" title="Copy" onClick={() => void native.copy(m.content)}><Copy size={13} /></button>
        <ReadAloud m={m} />
        <button className="ghost" aria-label="Continue from here in a new conversation" title="Continue from here in a new conversation" onClick={() => void branch(m)}><GitBranch size={13} /></button>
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

const PAINT = 'Make a picture of a cozy cabin in a snowy forest at night, with warm light in the windows.';
/** The suggestions of the start page, by name. Each can be switched off in the settings. */
export const IDEA_NAMES = ['Build something', 'Fix a project', 'Make a website', 'Research', 'Make a picture'];
const IDEAS = [['Build something', `Create a small ${SYSTEM} tool that shows my CPU and memory use in a clean window.`], ['Fix a project', 'Look at the project in my workspace, run its tests and fix what is broken.'], ['Make a website', 'Build a dark, modern portfolio website with React and TypeScript, and test it in the browser.'], ['Research', `Research how ${SYSTEM} handles HDR on external monitors and write a short report with sources.`]];

/** Marks matches with the highlighting of the browser itself, so the text of the answers is never changed. */
function Find({ scroller, text }: { scroller: React.RefObject<HTMLDivElement | null>; text: string }) {
  const [at, setAt] = useState(0); const [n, setN] = useState(0); const ranges = useRef<Range[]>([]); const messages = useStore((s) => s.messages); const all = CSS.highlights;
  useEffect(() => {
    const out: Range[] = []; const q = text.toLowerCase(); const root = scroller.current?.querySelector('.thread');
    if (q && root) { const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); for (let t = w.nextNode(); t && out.length < 1000; t = w.nextNode()) { const s = t.nodeValue!.toLowerCase(); for (let i = s.indexOf(q); i >= 0; i = s.indexOf(q, i + q.length)) { const r = document.createRange(); r.setStart(t, i); r.setEnd(t, i + q.length); out.push(r); } } }
    ranges.current = out; setN(out.length); setAt(Math.max(0, out.length - 1)); if (out.length) all.set('found', new Highlight(...out)); else all.delete('found'); return () => { all.delete('found'); all.delete('found-now'); };
  }, [text, messages]);
  useEffect(() => { const r = ranges.current[at]; if (!r || !n) { all.delete('found-now'); return; } all.set('found-now', new Highlight(r)); const e = scroller.current!; const b = r.getBoundingClientRect(); const a = e.getBoundingClientRect(); if (b.top < a.top + 60 || b.bottom > a.bottom - 20) e.scrollTop += b.top - a.top - a.height / 3; }, [at, n, text]);
  const go = (d: number) => n && setAt((at + d + n) % n); const close = () => useStore.setState({ find: null });
  return <div className="findbar" role="search"><Search size={14} /><input id="find" aria-label="Find in this conversation" placeholder="Find in this conversation" value={text} onChange={(e) => useStore.setState({ find: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); go(e.shiftKey ? 1 : -1); } if (e.key === 'Escape') close(); }} /><span className="small dim num" role="status">{text && (n ? `${at + 1} of ${n}` : 'Nothing')}</span><button className="ghost" aria-label="Earlier match" disabled={!n} onClick={() => go(-1)}><ChevronUp size={15} /></button><button className="ghost" aria-label="Later match" disabled={!n} onClick={() => go(1)}><ChevronDown size={15} /></button><button className="ghost" aria-label="Close the search" onClick={close}><X size={15} /></button></div>;
}

function Head() {
  const { current: c, hosts, find } = useStore(); useStore((s) => s.peek); const layout = useLayout(); const studio = useLook((s) => s.studio); const side = sides(window.innerWidth, studio); const busy = isBusy(c);
  const parts: Record<string, ReactNode> = {
    workspace: c && <button key="workspace" className="ghost" disabled={busy} aria-label={`Workspace ${c.workspace}`} title={`Workspace: ${c.workspace}\nClick to choose another folder`} onClick={async () => { const d = await native.pickFolder('Choose the workspace'); if (d) await attempt(() => api.updateConversation(c.id, { workspace: d })); }}><FolderOpen size={15} /><span className="clip" style={{ maxWidth: 160 }}>{baseName(c.workspace)}</span></button>,
    find: c && <button key="find" className={`ghost ${find !== null ? 'on' : ''}`} aria-label="Find in this conversation" title="Find in this conversation" onClick={() => { useStore.setState({ find: find === null ? '' : null }); setTimeout(() => document.getElementById('find')?.focus(), 30); }}><Search size={15} /></button>,
    model: <ModelMenu key="model" down />, panel: c && !side.panel && <button key="panel" className="ghost" aria-label="Show activity" title="Show activity" onClick={() => toggleSide('panel')}><PanelRight size={16} /></button>,
  };
  return <header className="head">
    {!side.sidebar && <button className="ghost" aria-label="Show sidebar" title="Show sidebar" onClick={() => toggleSide('sidebar')}><PanelLeft size={16} /></button>}
    {c && <><span className="clip title">{c.title}</span><button className={`ghost ${c.favorite ? 'on' : ''}`} aria-label="Favorite" title="Favorite" onClick={() => void attempt(() => api.updateConversation(c.id, { favorite: !c.favorite }))}><Star size={14} fill={c.favorite ? 'currentColor' : 'none'} /></button></>}
    <span className="grow" />{hosts.length > 0 && <span className="chip" title={`Websites contacted in this conversation:\n${hosts.join('\n')}`}><Globe size={13} />{hosts.length}</span>}
    {layout.header.order.filter((k) => !layout.header.hidden.includes(k)).map((k) => parts[k])}
  </header>;
}

export function Chat() {
  const s = useStore(); const { current: c, messages, live } = s; const stats = useLayout().stats; const scroller = useRef<HTMLDivElement>(null); const stick = useRef(true); const [away, setAway] = useState(false); const [shown, setShown] = useState(120);
  const busy = isBusy(c);
  const results = useMemo(() => new Map(messages.filter((m) => m.role === 'tool').map((m) => [m.toolCallId!, m])), [messages]);
  const visible = useMemo(() => messages.filter((m) => m.role !== 'tool'), [messages]); const lastAi = visible.findLast((m) => m.role === 'assistant')?.id;
  useEffect(() => { stick.current = !s.jump; setShown(s.jump || s.find !== null ? 1e6 : 120); }, [c?.id]);
  useEffect(() => { if (s.find) setShown(1e6); }, [s.find]);
  // A result of the search opens the conversation at that message.
  useEffect(() => { const e = s.jump && document.getElementById(`msg-${s.jump}`); if (!e) return; stick.current = false; e.scrollIntoView({ block: 'center' }); e.classList.add('hit-flash'); useStore.setState({ jump: null }); const t = setTimeout(() => e.classList.remove('hit-flash'), 1800); return () => clearTimeout(t); }, [s.jump, messages, shown]);
  useLayoutEffect(() => { const e = scroller.current; if (e && stick.current) e.scrollTop = e.scrollHeight; }, [messages, live, s.output, s.permissions, s.questions, s.problem, c?.id]);
  const hidden = s.settings?.hiddenIdeas ?? [];
  const onScroll = () => { const e = scroller.current!; const far = e.scrollHeight - e.scrollTop - e.clientHeight; stick.current = far < 60; setAway(far > 300); };
  return (
    <main className="main">
      <Head />
      {s.find !== null && <Find scroller={scroller} text={s.find} />}
      {!visible.length && !live ? (
        <div className="grow" style={{ minHeight: 0, overflowY: 'auto' }}><div className="welcome">
          <Logo size={42} /><h1>{s.settings?.userName ? `What shall we make, ${s.settings.userName}?` : 'What shall we make?'}</h1>
          <div className="ideas">{IDEAS.filter(([t]) => !hidden.includes(t)).map(([t, text]) => <button key={t} className="idea" onClick={() => window.dispatchEvent(new CustomEvent('idea', { detail: text }))}><b>{t}</b>{text}</button>)}
            {hidden.includes('Make a picture') ? null : s.settings?.imageUrl || s.pictures?.state === 'ready' ? <button className="idea" onClick={() => window.dispatchEvent(new CustomEvent('idea', { detail: PAINT }))}><b>Make a picture</b>{PAINT}</button>
              : s.pictures && s.pictures.state !== 'unsupported' && <button className="idea" onClick={() => useStore.setState({ settingsTab: 'media' })}><b>Make a picture</b>{s.pictures.state === 'installing' ? 'The picture generator is being downloaded.' : 'Add the picture generator first. You can see its size before anything is downloaded.'}</button>}</div>
        </div></div>
      ) : (
        <div className="scroll" ref={scroller} onScroll={onScroll}><div className="thread">
          {visible.length > shown && <button className="btn small" style={{ alignSelf: 'center' }} onClick={() => setShown(shown + 200)}>Show earlier messages</button>}
          {visible.slice(-shown).map((m) => (m.role === 'user' ? <UserMessage key={m.id} m={m} busy={busy} /> : <AiMessage key={m.id} m={m} results={results} running={m.id === lastAi ? s.running : NONE} output={m.id === lastAi ? s.output : NONE} last={m.id === lastAi && !live} busy={busy} stats={stats} />))}
          {live && <div className="msg-ai">{live.thinking && <Thinking text={live.thinking} active={!live.content} />}{live.content && <Markdown text={live.content} plain />}</div>}
          {s.permissions.map((r) => <Permission key={r.id} r={r} />)}{s.questions.map((r) => <Questions key={r.id} r={r} />)}
          {c?.status === 'running' && <div className="working" aria-live="polite"><Loader2 size={15} className="spin" /><span className="clip">{s.activity || 'Working'}{s.pausing && ' (pauses after this step)'}</span></div>}
          {c?.status === 'paused' && <div className="problem calm"><span className="grow">Paused. Nothing happens until you go on.</span><button className="btn small" onClick={() => void attempt(() => api.resume(c.id))}><Play size={13} />Go on</button></div>}
          {c?.status === 'interrupted' && <div className="problem"><CircleAlert size={16} /><span className="grow">{s.problem || 'This task was interrupted.'}</span><button className="btn small" onClick={() => { useStore.setState({ problem: '' }); void attempt(() => api.resume(c.id)); }}><Play size={13} />Continue</button></div>}
        </div></div>
      )}
      {away && <button className="btn small latest" onClick={() => { scroller.current!.scrollTo({ top: scroller.current!.scrollHeight, behavior: 'smooth' }); }}><ArrowDown size={14} />Latest</button>}
      <Composer />
    </main>
  );
}
const NONE = {};
