import { Folder, FolderPlus, PanelLeftClose, Pencil, Plus, Search, Settings2, Star, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Conversation, Project } from '@shared/types';
import { api, baseName, native } from './api';
import { Logo } from './App';
import { Dialog } from './ui';
import { attempt, newChat, open, refreshList, useStore } from './store';

function Item({ c }: { c: Conversation }) {
  const active = useStore((s) => s.current?.id === c.id); const [editing, setEditing] = useState(false); const [removing, setRemoving] = useState(false);
  const rename = async (title: string) => { setEditing(false); if (title.trim() && title !== c.title) await attempt(() => api.updateConversation(c.id, { title })); };
  if (editing) return <input autoFocus defaultValue={c.title} aria-label="Conversation name" onFocus={(e) => e.target.select()} onBlur={(e) => void rename(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setEditing(false); }} />;
  return (
    <div className={`item ${active ? 'active' : ''}`} role="button" tabIndex={0} title={c.title} onClick={() => void open(c.id)} onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) void open(c.id); }}>
      {c.status === 'running' && <i className="dot run" title="Working" />}{c.status === 'waiting' && <i className="dot wait" title="Waiting for you" />}
      <span className="clip grow">{c.title}</span>
      <span className="tools row" onClick={(e) => e.stopPropagation()}>
        <button className={`ghost ${c.favorite ? 'on' : ''}`} aria-label={c.favorite ? 'Remove from favorites' : 'Add to favorites'} title={c.favorite ? 'Remove from favorites' : 'Add to favorites'} onClick={() => void attempt(() => api.updateConversation(c.id, { favorite: !c.favorite }))}><Star size={13} fill={c.favorite ? 'currentColor' : 'none'} /></button>
        <button className="ghost" aria-label="Rename" title="Rename" onClick={() => setEditing(true)}><Pencil size={13} /></button>
        <button className="ghost" aria-label="Delete" title="Delete" onClick={() => setRemoving(true)}><Trash2 size={13} /></button>
      </span>
      {removing && (
        <Dialog title="Delete this conversation?" onClose={() => setRemoving(false)}>
          <p className="dim">"{c.title}" and its undo history are removed for good. Files in your folders stay as they are.</p>
          <div className="row" style={{ justifyContent: 'flex-end' }}><button className="btn" onClick={() => setRemoving(false)}>Cancel</button>
            <button className="btn danger" onClick={async () => { setRemoving(false); if (active) await open(null); await attempt(() => api.deleteConversation(c.id)); }}>Delete</button></div>
        </Dialog>
      )}
    </div>
  );
}

function ProjectDialog({ project, onClose }: { project: Partial<Project>; onClose: () => void }) {
  const [p, setP] = useState({ name: '', path: '', instructions: '', ...project });
  const pick = async () => { const d = await native.pickFolder('Choose the project folder'); if (d) setP((x) => ({ ...x, path: d, name: x.name || baseName(d) })); };
  return (
    <Dialog title={project.id ? 'Edit project' : 'New project'} onClose={onClose}>
      <div className="field"><label htmlFor="pp">Folder</label><div className="row"><input id="pp" value={p.path} readOnly placeholder="Choose a folder" /><button className="btn" onClick={() => void pick()}>Choose</button></div><p className="small faint">The assistant can work freely inside this folder.</p></div>
      <div className="field"><label htmlFor="pn">Name</label><input id="pn" value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} /></div>
      <div className="field"><label htmlFor="pi">Instructions</label><textarea id="pi" rows={4} value={p.instructions} placeholder="Optional. For example: use TypeScript and run npm test after changes." onChange={(e) => setP({ ...p, instructions: e.target.value })} /></div>
      <div className="row">
        {project.id && <button className="btn danger" onClick={async () => { await attempt(() => api.deleteProject(project.id!)); await refreshList(); onClose(); }}>Remove project</button>}<span className="grow" />
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn primary" disabled={!p.path || !p.name.trim()} onClick={async () => { if (await attempt(() => api.saveProject(p))) { await refreshList(); onClose(); } }}>Save</button>
      </div>
    </Dialog>
  );
}

export function Sidebar() {
  const { conversations, projects, search } = useStore(); const [edit, setEdit] = useState<Partial<Project> | null>(null); const [text, setText] = useState(search);
  useEffect(() => { const t = setTimeout(() => { useStore.setState({ search: text }); void refreshList(); }, 180); return () => clearTimeout(t); }, [text]);
  const favorites = conversations.filter((c) => c.favorite); const loose = conversations.filter((c) => !c.favorite && !c.projectId);
  return (
    <aside className="sidebar">
      <div className="brand"><Logo /><span className="grow">Hearth</span><button className="ghost" aria-label="Hide sidebar" title="Hide sidebar (Ctrl+B)" onClick={() => useStore.setState({ sidebar: false })}><PanelLeftClose size={16} /></button></div>
      <div className="side-top">
        <button className="btn" title="Ctrl+N" onClick={() => void newChat()}><Plus size={16} />New conversation</button>
        <div className="searchbox"><Search size={14} /><input aria-label="Search conversations" placeholder="Search" value={text} onChange={(e) => setText(e.target.value)} /></div>
      </div>
      <nav className="list">
        {favorites.length > 0 && <><div className="group">Favorites</div>{favorites.map((c) => <Item key={c.id} c={c} />)}</>}
        <div className="group">Projects<button className="ghost" aria-label="New project" title="New project" onClick={() => setEdit({})}><FolderPlus size={14} /></button></div>
        {projects.length === 0 && <button className="item faint" onClick={() => setEdit({})}>Add a project folder</button>}
        {projects.map((p) => (
          <div key={p.id}>
            <div className="item" role="button" tabIndex={0} title={`New conversation in ${p.path}`} onClick={() => void newChat(p.id)} onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) void newChat(p.id); }}>
              <Folder size={14} /><span className="clip grow">{p.name}</span><span className="tools row" onClick={(e) => e.stopPropagation()}><button className="ghost" aria-label="Edit project" title="Edit project" onClick={() => setEdit(p)}><Pencil size={13} /></button></span><Plus size={13} />
            </div>
            <div style={{ paddingLeft: 14 }}>{conversations.filter((c) => c.projectId === p.id && !c.favorite).map((c) => <Item key={c.id} c={c} />)}</div>
          </div>
        ))}
        {loose.length > 0 && <div className="group">Conversations</div>}
        {loose.map((c) => <Item key={c.id} c={c} />)}
        {search && !conversations.length && <p className="small faint" style={{ padding: 10 }}>Nothing found for "{search}".</p>}
      </nav>
      <div className="side-foot"><button className="item" title="Ctrl+," onClick={() => useStore.setState({ settingsTab: 'general' })}><Settings2 size={15} />Settings</button></div>
      {edit && <ProjectDialog project={edit} onClose={() => setEdit(null)} />}
    </aside>
  );
}
