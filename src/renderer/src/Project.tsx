import { ArrowLeft, FileText, FolderOpen, MessageSquarePlus, RefreshCw, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { MEMORY_CATEGORIES, type MemoryCategory, type Project, type ProjectPage } from '@shared/types';
import { ago, api, baseName, native, tokens } from './api';
import { MODES } from './Menus';
import { attempt, modelLabel, newChat, open, refreshList, showProject, toast, useStore } from './store';
import { ToolRules } from './ToolRules';
import { Dialog, HeadTabs, Text } from './ui';

export const CATEGORY: Record<MemoryCategory, string> = { preference: 'Preference', project: 'Project', decision: 'Decision', task: 'Earlier task', progress: 'Progress', discovery: 'Discovery' };

export function NewProject({ onClose }: { onClose: () => void }) {
  const [p, setP] = useState({ name: '', path: '', instructions: '' }); const pick = async () => { const d = await native.pickFolder('Choose the project folder'); if (d) setP((x) => ({ ...x, path: d, name: x.name || baseName(d) })); };
  return <Dialog title="New project" onClose={onClose}>
    <div className="field"><label htmlFor="pp">Folder</label><div className="row"><input id="pp" value={p.path} readOnly placeholder="Choose a folder" /><button className="btn" onClick={() => void pick()}>Choose</button></div><p className="small faint">The assistant can work freely inside this folder.</p></div>
    <div className="field"><label htmlFor="pn">Name</label><input id="pn" value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} /></div>
    <div className="field"><label htmlFor="pi">Instructions</label><textarea id="pi" rows={4} value={p.instructions} placeholder="Optional. For example: use TypeScript and run npm test after changes." onChange={(e) => setP({ ...p, instructions: e.target.value })} /></div>
    <div className="row" style={{ justifyContent: 'flex-end' }}><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!p.path || !p.name.trim()} onClick={async () => { const x = await attempt(() => api.saveProject(p)); if (x) { await refreshList(); onClose(); showProject(x.id); } }}>Create</button></div>
  </Dialog>;
}

export function MemoryDialog({ start, onClose }: { start: { id?: string; category: MemoryCategory; projectId: string | null; content: string }; onClose: () => void }) {
  const [edit, setEdit] = useState(start); const projects = useStore((s) => s.projects);
  return <Dialog title={edit.id ? 'Edit memory' : 'New memory'} onClose={onClose}><textarea rows={4} aria-label="Memory" value={edit.content} onChange={(e) => setEdit({ ...edit, content: e.target.value })} /><div className="two"><select aria-label="Category" value={edit.category} onChange={(e) => setEdit({ ...edit, category: e.target.value as MemoryCategory })}>{MEMORY_CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY[c]}</option>)}</select><select aria-label="Project" value={edit.projectId ?? ''} onChange={(e) => setEdit({ ...edit, projectId: e.target.value || null })}><option value="">All projects</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
    <div className="row" style={{ justifyContent: 'flex-end' }}><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!edit.content.trim()} onClick={async () => { if (await attempt(() => api.saveMemory(edit))) onClose(); }}>Save</button></div></Dialog>;
}

const TABS = { work: 'Work', instructions: 'Instructions', memory: 'Memory', files: 'Files', settings: 'Settings' } as const;
export function ProjectView() {
  const { projectId, models, settings } = useStore(); const s = useStore(); const [v, setV] = useState<ProjectPage | null>(null); const [tab, setTab] = useState<keyof typeof TABS>('work'); const [memory, setMemory] = useState<Parameters<typeof MemoryDialog>[0]['start'] | null>(null); const [busy, setBusy] = useState(false); const [remove, setRemove] = useState(false);
  const load = () => void api.projectPage(projectId!).then(setV, (e: Error) => { toast(e.message, 'error'); void open(null); }); useEffect(() => { setV(null); load(); }, [projectId]); useEffect(load, [s.conversations]);
  const save = async (p: Partial<Project>) => { if (v && (await attempt(() => api.saveProject({ ...v.project, ...p })))) { await refreshList(); load(); } };
  const back = <button className="ghost" aria-label="Back to the conversation" title="Back to the conversation" onClick={() => useStore.setState({ view: 'chat' })}><ArrowLeft size={16} /></button>;
  if (!v) return <main className="main"><header className="head">{back}</header><div className="page"><div className="skeleton tall" /></div></main>;
  const p = v.project;
  return <main className="main">
    <header className="head">{back}<h1 className="title clip">{p.name}</h1><HeadTabs label="Project" tabs={TABS} value={tab} onChange={setTab} /></header>
    <div className="scroll" key={tab}><div className="page">
      {tab === 'work' && <><div className="row wrap"><button className="btn primary" onClick={() => void newChat(p.id)}><MessageSquarePlus size={15} />New conversation</button><button className="btn" onClick={() => void attempt(() => native.openFolder(p.path))}><FolderOpen size={15} />Open the folder</button><span className="dim clip grow" title={p.path}>{p.path}</span></div>
        {v.tasks.length ? <table className="grid"><thead><tr><th>Conversation</th><th>Plan</th><th>Files changed</th><th>Written</th><th>Last used</th></tr></thead><tbody>{v.tasks.map((t) => <tr key={t.id} className="click" onClick={() => void open(t.id)}><td><button className="link plain" onClick={(e) => { e.stopPropagation(); void open(t.id); }}>{t.title}</button>{t.archived && <span className="tag" style={{ marginLeft: 8 }}>Archived</span>}{t.status !== 'idle' && <span className="tag" style={{ marginLeft: 8 }}>{{ running: 'Working', waiting: 'Waiting for you', paused: 'Paused', interrupted: 'Not finished', idle: '' }[t.status]}</span>}</td><td className="num">{t.steps ? `${t.done} of ${t.steps}` : <span className="faint">none</span>}</td><td className="num">{t.files}</td><td className="num">{tokens(t.tokens)} tokens</td><td className="num">{ago(t.updatedAt)}</td></tr>)}</tbody></table>
          : <p className="dim">No conversations yet. Start one and describe what you want done in this folder.</p>}</>}
      {tab === 'instructions' && <Text id="pi" area rows={14} label="Instructions for this project" hint="Sent with every conversation of this project. Good things to write here: technologies, how to test, style, and what must not be changed." value={p.instructions} onSave={(instructions) => void save({ instructions })} />}
      {tab === 'memory' && <><div className="row"><p className="dim grow">Facts the assistant keeps for this project. They are stored only on this computer.</p><button className="btn small" onClick={() => setMemory({ category: 'project', projectId: p.id, content: '' })}>Add a memory</button></div>
        {v.memories.length > 0 ? <div className="rows">{v.memories.map((m) => <div key={m.id} className="row"><div className="grow"><p>{m.content}</p><span className="small faint">{CATEGORY[m.category]}, {ago(m.updatedAt)}</span></div><button className="ghost" onClick={() => setMemory(m)}>Edit</button><button className="ghost" aria-label="Delete memory" onClick={() => void attempt(() => api.deleteMemory(m.id)).then(load)}><Trash2 size={13} /></button></div>)}</div> : <p className="dim">Nothing is stored yet.</p>}</>}
      {tab === 'files' && <><section className="col"><h3 className="cap">Search index</h3><div className="row"><p className="dim grow">{v.index.files ? `${v.index.files.toLocaleString()} files are searchable${v.index.updatedAt ? `, checked ${ago(v.index.updatedAt) === 'now' ? 'just now' : `${ago(v.index.updatedAt)} ago`}` : ''}.` : 'Not built yet. It is built by itself with the first question.'} With it the assistant finds the right places without reading everything again.</p><button className="btn small" disabled={busy} onClick={async () => { setBusy(true); await attempt(() => api.updateProjectIndex(p.id)); setBusy(false); load(); }}><RefreshCw size={13} className={busy ? 'spin' : ''} />{busy ? 'Reading' : 'Update now'}</button></div></section>
        <section className="col"><h3 className="cap">Documents</h3>{v.docs.length ? v.docs.map((f) => <div key={f} className="row"><FileText size={14} color="var(--dim)" /><span className="grow clip" title={f}>{f.slice(p.path.length + 1)}</span><button className="ghost" onClick={() => void native.showPath(f)}>Show in folder</button></div>) : <p className="dim">There are no documents in this folder or its docs folder.</p>}</section></>}
      {tab === 'settings' && <>
        <Text id="pn" label="Name" value={p.name} onSave={(name) => void save({ name })} />
        <div className="field"><label htmlFor="pp">Folder</label><div className="row"><input id="pp" value={p.path} readOnly /><button className="btn" onClick={async () => { const d = await native.pickFolder('Choose the project folder'); if (d) await save({ path: d }); }}>Choose</button></div></div>
        <div className="two"><div className="field"><label htmlFor="pm">New conversations may</label><select id="pm" value={p.settings.mode ?? ''} onChange={(e) => void save({ settings: { ...p.settings, mode: (e.target.value || null) as typeof p.settings.mode } })}><option value="">As in the settings ({MODES.find((m) => m.id === settings?.mode)?.name})</option>{MODES.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></div>
          <div className="field"><label htmlFor="pmo">Model</label><select id="pmo" value={p.settings.model ?? ''} onChange={(e) => void save({ settings: { ...p.settings, model: e.target.value || null } })}><option value="">As in the settings ({modelLabel(s, settings?.model ?? '')})</option>{models.map((m) => <option key={m.name} value={m.name}>{modelLabel(s, m.name)}</option>)}</select></div></div>
        <section className="col"><h3 className="cap">Tools in this project</h3><ToolRules value={p.settings.toolRules} onChange={(toolRules) => void save({ settings: { ...p.settings, toolRules } })} inherited={settings?.toolRules} /></section>
        <section className="col"><h3 className="cap">Remove</h3><div className="row"><p className="dim grow">Takes the project and its memories out of Hearth. The folder, its files and your conversations stay.</p><button className="btn danger" onClick={() => setRemove(true)}>Remove project</button></div></section></>}
    </div></div>
    {memory && <MemoryDialog start={memory} onClose={() => { setMemory(null); load(); }} />}
    {remove && <Dialog title={`Remove ${p.name}?`} onClose={() => setRemove(false)}><p className="dim">{v.memories.length ? `${v.memories.length} memories of this project are deleted. ` : ''}Files in {p.path} are not touched.</p><div className="row" style={{ justifyContent: 'flex-end' }}><button className="btn" onClick={() => setRemove(false)}>Cancel</button><button className="btn danger" onClick={async () => { await attempt(() => api.deleteProject(p.id)); useStore.setState({ view: 'chat', projectId: null }); await refreshList(); }}>Remove</button></div></Dialog>}
  </main>;
}
