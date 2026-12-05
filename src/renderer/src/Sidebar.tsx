import { Archive, ArchiveRestore, ArrowLeft, Boxes, CircleArrowUp, FileDown, Folder, FolderPlus, GitBranch, Heart, MoreHorizontal, Palette, PanelLeftClose, Pencil, Plus, Search, Settings2, Star, Trash2 } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import type { Conversation } from '@shared/types';
import { ago, api, native } from './api';

/** The Ko-fi page of the maker of Hearth. */
export const SUPPORT = 'https://ko-fi.com/luhrux';
import { Logo } from './App';
import { archive, saveConversation, toggleSide } from './commands';
import { useLayout, useLook } from './look';
import { Menu } from './Menus';
import { NewProject } from './Project';
import { attempt, newChat, open, refreshList, showModels, showProject, useStore } from './store';
import { Dialog } from './ui';

/** The text around a search hit, without Markdown signs and without half words. */
const plain = (s: string) => s.replace(/[*`#]+/g, '');
const start = (s: string) => { const t = plain(s); return t.length <= 30 ? t : `… ${t.slice(-30).replace(/^\S*\s/, '')}`; };

function Item({ c }: { c: Conversation }) {
  const active = useStore((s) => s.view === 'chat' && s.current?.id === c.id); const [editing, setEditing] = useState(false); const [removing, setRemoving] = useState(false);
  const rename = async (title: string) => { setEditing(false); if (title.trim() && title !== c.title) await attempt(() => api.updateConversation(c.id, { title })); };
  if (editing) return <input autoFocus defaultValue={c.title} aria-label="Conversation name" onFocus={(e) => e.target.select()} onBlur={(e) => void rename(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setEditing(false); }} />;
  return (
    <div className={`item ${active ? 'active' : ''}`} role="button" tabIndex={0} title={c.title} onClick={() => void open(c.id)} onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) void open(c.id); }}>
      {c.status === 'running' && <i className="dot run" title="Working" />}{c.status === 'waiting' && <i className="dot wait" title="Waiting for you" />}{c.status === 'paused' && <i className="dot" title="Paused" />}{c.parentId && c.status === 'idle' && <GitBranch size={12} aria-label="Branch of another conversation" />}
      <span className="clip grow">{c.title}</span>
      <span className="tools row" onClick={(e) => e.stopPropagation()}>
        <button className={`ghost ${c.favorite ? 'on' : ''}`} aria-label={c.favorite ? 'Remove from favorites' : 'Add to favorites'} title={c.favorite ? 'Remove from favorites' : 'Add to favorites'} onClick={() => void attempt(() => api.updateConversation(c.id, { favorite: !c.favorite }))}><Star size={13} fill={c.favorite ? 'currentColor' : 'none'} /></button>
        <Menu down title="More" button={<MoreHorizontal size={14} />}>{(close) => <>
          <button onClick={() => { close(); setEditing(true); }}><Pencil size={14} />Rename</button>
          <button onClick={() => { close(); void saveConversation(c.id, 'md'); }}><FileDown size={14} />Save as a document</button>
          <button onClick={() => { close(); void archive(c.id, !c.archived); }}>{c.archived ? <ArchiveRestore size={14} /> : <Archive size={14} />}{c.archived ? 'Take out of the archive' : 'Archive'}</button>
          <button onClick={() => { close(); setRemoving(true); }}><Trash2 size={14} />Delete</button></>}</Menu>
      </span>
      {removing && (
        <Dialog title="Delete this conversation?" onClose={() => setRemoving(false)}>
          <p className="dim">"{c.title}" and its undo history are removed for good. Files in your folders stay as they are.</p>
          <div className="row" style={{ justifyContent: 'flex-end' }}><button className="btn" onClick={() => setRemoving(false)}>Cancel</button>
            <button className="btn danger" onClick={async () => { setRemoving(false); if (useStore.getState().current?.id === c.id) await open(null); await attempt(() => api.deleteConversation(c.id)); }}>Delete</button></div>
        </Dialog>
      )}
    </div>
  );
}

const DAY = 864e5;
function byTime(list: Conversation[]): [string, Conversation[]][] {
  const today = new Date().setHours(0, 0, 0, 0); const out: [string, Conversation[]][] = [['Today', []], ['Yesterday', []], ['Last 7 days', []], ['Last 30 days', []], ['Older', []]];
  for (const c of list) out[c.updatedAt >= today ? 0 : c.updatedAt >= today - DAY ? 1 : c.updatedAt >= today - 7 * DAY ? 2 : c.updatedAt >= today - 30 * DAY ? 3 : 4][1].push(c);
  return out.filter(([, l]) => l.length);
}

export function Sidebar() {
  const { conversations, projects, search, found, archive: inArchive, view, projectId, update } = useStore(); const layout = useLayout().sidebar; const [add, setAdd] = useState(false); const [text, setText] = useState(search);
  useEffect(() => { const t = setTimeout(() => { if (text !== useStore.getState().search) { useStore.setState({ search: text }); void refreshList(); } }, 180); return () => clearTimeout(t); }, [text]);
  const favorites = conversations.filter((c) => c.favorite); const loose = conversations.filter((c) => !c.favorite && (!c.projectId || !projects.some((p) => p.id === c.projectId))); const showArchive = (on: boolean) => { useStore.setState({ archive: on }); void refreshList(); };
  const sections: Record<string, ReactNode> = {
    favorites: favorites.length > 0 && <section key="favorites"><div className="group">Favorites</div>{favorites.map((c) => <Item key={c.id} c={c} />)}</section>,
    projects: <section key="projects"><div className="group">Projects<button className="ghost" aria-label="New project" title="New project" onClick={() => setAdd(true)}><FolderPlus size={14} /></button></div>
      {projects.length === 0 && <button className="item faint" onClick={() => setAdd(true)}>Add a project folder</button>}
      {projects.map((p) => <div key={p.id}>
        <div className={`item ${view === 'project' && projectId === p.id ? 'active' : ''}`} role="button" tabIndex={0} title={p.path} onClick={() => showProject(p.id)} onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) showProject(p.id); }}><Folder size={14} /><span className="clip grow">{p.name}</span><button className="ghost" aria-label={`New conversation in ${p.name}`} title="New conversation in this project" onClick={(e) => { e.stopPropagation(); void newChat(p.id); }}><Plus size={13} /></button></div>
        <div className="nested">{conversations.filter((c) => c.projectId === p.id && !c.favorite).slice(0, search ? 50 : 6).map((c) => <Item key={c.id} c={c} />)}</div></div>)}</section>,
    conversations: loose.length > 0 && <section key="conversations">{byTime(loose).map(([t, l]) => <div key={t}><div className="group">{t}</div>{l.map((c) => <Item key={c.id} c={c} />)}</div>)}</section>,
  };
  const support = useStore((s) => s.settings?.supportButton ?? true);
  return (
    <aside className="sidebar">
      <div className="brand"><Logo /><span className="grow">Hearth</span><button className="ghost" aria-label="Hide sidebar" title="Hide sidebar" onClick={() => toggleSide('sidebar')}><PanelLeftClose size={16} /></button></div>
      <div className="side-top">
        <button className="btn" onClick={() => void newChat()}><Plus size={16} />New conversation</button>
        <div className="searchbox"><Search size={14} /><input id="search" aria-label="Search conversations" placeholder="Search" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') setText(''); }} /></div>
      </div>
      <nav className="list" aria-label="Conversations">
        {inArchive && <button className="item" onClick={() => showArchive(false)}><ArrowLeft size={14} />Back from the archive</button>}
        {inArchive ? conversations.map((c) => <Item key={c.id} c={c} />) : layout.order.filter((k) => !layout.hidden.includes(k)).map((k) => sections[k])}
        {inArchive && !conversations.length && !search && <p className="small faint" style={{ padding: 10 }}>The archive is empty.</p>}
        {found.length > 0 && <section><div className="group">In messages</div>{found.slice(0, 30).map((f) => <button key={f.messageId} className="found" onClick={() => void open(f.conversationId, f.messageId)}><span className="clip">{f.title}</span><span className="small">{start(f.before)}<mark>{f.match}</mark>{plain(f.after)}</span><span className="small faint">{f.role === 'user' ? 'You' : 'Hearth'}, {ago(f.createdAt)}</span></button>)}</section>}
        {search && !conversations.length && !found.length && <p className="small faint" style={{ padding: 10 }}>Nothing found for "{search}".</p>}
      </nav>
      <div className="side-foot">
        {update && ['available', 'downloading', 'ready'].includes(update.state) && <button className="item update" onClick={() => useStore.setState({ settingsTab: 'about' })}><CircleArrowUp size={15} />{update.state === 'ready' ? `Install Hearth ${update.version}` : `Update to ${update.version}`}</button>}
        {support && <button className="item support" title={SUPPORT} onClick={() => void native.openLink(SUPPORT)}><Heart size={15} />Help me buy a fursuit</button>}
        <button className={`item ${view === 'models' ? 'active' : ''}`} onClick={() => showModels()}><Boxes size={15} />Models</button><button className="item" onClick={() => useLook.setState((s) => ({ studio: !s.studio }))}><Palette size={15} />Appearance</button>
        <button className="item" onClick={() => showArchive(!inArchive)}><Archive size={15} />{inArchive ? 'Close the archive' : 'Archive'}</button><button className="item" onClick={() => useStore.setState({ settingsTab: 'general' })}><Settings2 size={15} />Settings</button></div>
      {add && <NewProject onClose={() => setAdd(false)} />}
    </aside>
  );
}
