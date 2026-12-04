import { CornerDownLeft, Cpu, Folder, LayoutPanelLeft, MessageSquare, Palette as Colors, TextSearch, Zap } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { allThemes, WORKSPACES } from '@shared/appearance';
import type { FoundMessage } from '@shared/types';
import { api } from './api';
import { keyOf, type Command } from './commands';
import { chooseTheme, chooseWorkspace, useLook } from './look';
import { attempt, modelLabel, open, showProject, useStore } from './store';
import { Dialog } from './ui';

interface Entry { id: string; icon: ReactNode; text: string; kind: string; key?: string; run: () => void }
const close = () => useStore.setState({ palette: false });

/** One field that reaches everything: commands, conversations, projects, models, themes and layouts. */
export function Palette({ commands }: { commands: Command[] }) {
  const s = useStore(); const a = useLook((x) => x.a); const [q, setQ] = useState(''); const [at, setAt] = useState(0); const [found, setFound] = useState<FoundMessage[]>([]); const list = useRef<HTMLDivElement>(null);
  useEffect(() => { setAt(0); if (q.trim().length < 3) { setFound([]); return; } const t = setTimeout(() => void api.findMessages(q).then((f) => setFound(f.slice(0, 8)), () => undefined), 150); return () => clearTimeout(t); }, [q]);
  const all = useMemo((): Entry[] => [
    ...commands.filter((c) => c.id !== 'palette' && (!c.when || c.when())).map((c) => ({ id: `c-${c.id}`, icon: <Zap size={15} />, text: c.name, kind: '', key: keyOf(c), run: c.run })),
    ...s.conversations.map((c) => ({ id: `o-${c.id}`, icon: <MessageSquare size={15} />, text: c.title, kind: 'Conversation', run: () => void open(c.id) })), ...s.projects.map((p) => ({ id: `p-${p.id}`, icon: <Folder size={15} />, text: p.name, kind: 'Project', run: () => showProject(p.id) })),
    ...s.models.map((m) => ({ id: `m-${m.name}`, icon: <Cpu size={15} />, text: `Use ${modelLabel(s, m.name)}`, kind: s.current ? 'Model for this conversation' : 'Model', run: () => void attempt(async () => { const c = useStore.getState().current; if (c) await api.updateConversation(c.id, { model: m.name }); else useStore.setState({ settings: (await api.useModel(m.name)).settings }); }) })),
    ...WORKSPACES.map((w) => ({ id: `w-${w.id}`, icon: <LayoutPanelLeft size={15} />, text: `Layout: ${w.name}`, kind: a.workspace === w.id ? 'In use' : 'Layout', run: () => chooseWorkspace(w.id) })), ...allThemes(a).map((t) => ({ id: `t-${t.id}`, icon: <Colors size={15} />, text: `Theme: ${t.name}`, kind: t.base === 'dark' ? 'Dark' : 'Light', run: () => chooseTheme(t.id) })),
  ], [s.conversations, s.projects, s.models, s.current, s.advice, a]);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean); const hits = all.filter((e) => { const t = `${e.text} ${e.kind}`.toLowerCase(); return words.every((w) => t.includes(w)); }).slice(0, words.length ? 30 : 24);
  const shown: Entry[] = [...hits, ...found.map((f) => ({ id: `f-${f.messageId}`, icon: <TextSearch size={15} />, text: `${f.before}${f.match}${f.after}`, kind: f.title, run: () => void open(f.conversationId, f.messageId) }))]; const now = Math.min(at, shown.length - 1);
  useEffect(() => { list.current?.querySelector('.on')?.scrollIntoView({ block: 'nearest' }); }, [now]);
  const go = (e: Entry | undefined) => { if (!e) return; close(); setTimeout(e.run); };
  return <Dialog title="Search" bare onClose={close}>
    <input autoFocus className="palette-input" role="combobox" aria-expanded aria-controls="palette-list" aria-activedescendant={shown[now]?.id} aria-label="Search commands and conversations" placeholder="Type a command, a conversation or a word from a message" value={q} onChange={(e) => setQ(e.target.value)}
      onKeyDown={(e) => { const d = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0; if (d && shown.length) { e.preventDefault(); setAt((now + d + shown.length) % shown.length); } else if (e.key === 'Enter') { e.preventDefault(); go(shown[now]); } }} />
    <div className="palette-list" id="palette-list" role="listbox" ref={list}>{shown.map((e, i) => <div key={e.id} id={e.id} role="option" aria-selected={i === now} className={`hit ${i === now ? 'on' : ''}`} onMouseMove={() => i !== now && setAt(i)} onClick={() => go(e)}>{e.icon}<span className="grow clip">{e.text}</span><span className="small faint clip">{e.kind}</span>{e.key && <kbd>{e.key}</kbd>}{i === now && !e.key && <CornerDownLeft size={13} />}</div>)}
      {!shown.length && <p className="dim" style={{ padding: 14 }}>Nothing matches.</p>}</div>
  </Dialog>;
}
