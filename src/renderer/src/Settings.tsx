import { Plug, Trash2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { CustomTool, LogEntry, McpServerState, Memory, MemoryCategory, Schedule, StoragePart } from '@shared/types';
import { describe, localTime } from '../../backend/services/schedule';
import { ago, api, bytes, LINUX, native, SHELL, WINDOWS } from './api';
import { COMMANDS, keyOf, pressed } from './commands';
import { useLook } from './look';
import { CATEGORY, MemoryDialog } from './Project';
import { attempt, refreshList, saveSettings, showModels, toast, useStore } from './store';
import { IDEA_NAMES } from './Chat';
import { Pictures, Speech } from './Pictures';
import { RemoteSettings } from './Remote';
import { PcStatus } from './Status';
import { ToolRules } from './ToolRules';
import { Updates } from './Updates';
import { Dialog, Range, Reset, Segments, Text, Toggle } from './ui';
import { read, stopReading, useVoice } from './speech';

const TABS = [['general', 'General'], ['answers', 'Answers'], ['permissions', 'Permissions'], ['memory', 'Memory'], ['scheduled', 'Scheduled'], ['tools', 'Tools and MCP'], ['media', 'Pictures and speech'], ['remote', 'Remote access'], ['status', 'Your PC'], ['keys', 'Keyboard'], ['data', 'Data'], ['log', 'Activity log'], ['about', 'About']] as const;

function General() {
  const s = useStore((x) => x.settings)!;
  return <><h2>General</h2>
    <Text id="un" label="Your name" value={s.userName} onSave={(v) => void saveSettings({ userName: v.trim() })} />
    <Text id="in" area label="Instructions for every conversation" value={s.instructions} placeholder="For example: answer in German, prefer Python, keep code simple." onSave={(v) => void saveSettings({ instructions: v })} />
    <div className="field"><label htmlFor="wr">Default workspace</label><div className="row"><input id="wr" readOnly value={s.workspaceRoot} /><button className="btn" onClick={async () => { const d = await native.pickFolder('Choose the workspace'); if (d) await saveSettings({ workspaceRoot: d }); }}>Choose</button></div><p className="small faint">Used for new conversations without a project.</p></div>
    <div className="field"><span className="label">Hearth opens with</span><Segments label="Hearth opens with" value={s.startWith} options={{ new: 'A new conversation', last: 'The last conversation' }} onChange={(startWith) => void saveSettings({ startWith })} /></div>
    <Toggle label='Show "Help me buy a fursuit"' hint="A button in the sidebar that opens the Ko-fi page of the maker of Hearth in your browser, for anyone who wants to support it." value={s.supportButton} onChange={(v) => void saveSettings({ supportButton: v })} />
    <section className="col" aria-label="Suggestions on the start page"><h3>Suggestions on the start page</h3>{IDEA_NAMES.map((n) => <Toggle key={n} label={n} value={!s.hiddenIdeas.includes(n)} onChange={(v) => void saveSettings({ hiddenIdeas: v ? s.hiddenIdeas.filter((x) => x !== n) : [...s.hiddenIdeas, n] })} />)}</section>
    <Toggle label="Tell me when a task is finished" hint="A message of the system, while Hearth is not in front." value={s.notifyDone} onChange={(v) => void saveSettings({ notifyDone: v })} />
    <Toggle label="Load the model when Hearth opens" hint="The first answer then starts sooner. The model takes up memory from the beginning." value={s.preloadModel} onChange={(v) => void saveSettings({ preloadModel: v })} />
    <Toggle label={`Open Hearth when you sign in${WINDOWS ? " to Windows" : ""}`} value={s.openAtLogin} onChange={(v) => void saveSettings({ openAtLogin: v })} />
    <div className="line"><div><b style={{ fontWeight: 550 }}>Appearance</b><p className="small dim">Themes, colors, fonts, layout and wallpaper.</p></div><button className="btn small" onClick={() => { useStore.setState({ settingsTab: null }); useLook.setState({ studio: true }); }}>Change the appearance</button></div>
    <div className="two"><Text id="ms" type="number" label="Steps before pausing" hint="Not with full autonomy." value={s.maxSteps} onSave={(v) => void saveSettings({ maxSteps: Number(v) })} /><Text id="mm" type="number" label="Minutes before pausing" value={s.maxMinutes} onSave={(v) => void saveSettings({ maxMinutes: Number(v) })} /></div>
    <Text id="ct" type="number" label="Seconds before a command is stopped" value={s.commandTimeoutSec} onSave={(v) => void saveSettings({ commandTimeoutSec: Number(v) })} />
  </>;
}

function Answers() {
  const { settings: s, models } = useStore(); const [max, setMax] = useState(0);
  useEffect(() => { if (s && models.some((m) => m.name === s.model)) void api.modelDetails(s.model).then((d) => setMax(d.contextLength), () => setMax(0)); }, [s?.model, models.length]);
  if (!s) return null;
  return <><h2>Answers</h2>
    <div className="line"><div><b style={{ fontWeight: 550 }}>Standard model</b><p className="small dim">{s.model || 'None yet'}</p></div><button className="btn small" onClick={() => showModels()}>Choose a model</button></div>
    <Toggle label="Let the model think first" hint="Slower answers, but better results on hard tasks." value={s.thinking} onChange={(v) => void saveSettings({ thinking: v })} />
    <div className="field"><label htmlFor="cx">Context length</label><select id="cx" value={s.numCtx} onChange={(e) => void saveSettings({ numCtx: Number(e.target.value) })}>{[...new Set([8192, 16384, 24576, 32768, 49152, 65536, 98304, 131072, s.numCtx])].sort((x, y) => x - y).filter((n) => !max || n <= max || n === s.numCtx).map((n) => <option key={n} value={n}>{n.toLocaleString()} tokens</option>)}</select><p className="small faint">How much the model can keep in view. More needs more memory and can be slower.{max > 0 && ` This model supports up to ${max.toLocaleString()}.`}</p></div>
    <Range label="Shorten older messages when the context is this full" value={s.contextBudget} min={0.4} max={0.95} step={0.05} unit="%" onChange={(v) => void saveSettings({ contextBudget: v })} onReset={s.contextBudget !== 0.85 ? () => void saveSettings({ contextBudget: 0.85 }) : undefined} />
    <div className="two"><Text id="te" type="number" label="Temperature" hint="Lower is more predictable. 0.6 suits most work." value={s.temperature} onSave={(v) => void saveSettings({ temperature: Number(v) })} /><Text id="tp" type="number" label="Top P" hint="How many likely words are considered, from 0 to 1." value={s.topP} onSave={(v) => void saveSettings({ topP: Number(v) })} /><Text id="tk" type="number" label="Top K" hint="0 uses the standard of the model." value={s.topK} onSave={(v) => void saveSettings({ topK: Number(v) })} /><Text id="mo" type="number" label="Longest answer, in tokens" value={s.maxOutput} onSave={(v) => void saveSettings({ maxOutput: Number(v) })} /></div>
    <Text id="ka" type="number" label="Minutes to keep the model loaded" hint="After that its memory is free for other programs, and the next answer takes longer to start." value={s.keepAliveMin} onSave={(v) => void saveSettings({ keepAliveMin: Number(v) })} />
  </>;
}

function Shortcuts() {
  const s = useStore((x) => x.settings)!; const [rec, setRec] = useState('');
  useEffect(() => {
    if (!rec) return;
    const key = (e: KeyboardEvent) => {
      e.preventDefault(); e.stopPropagation(); if (e.key === 'Escape') { setRec(''); return; } const k = pressed(e); if (!k) return;
      if (!/Ctrl|Alt|Win/.test(k) && !/^(Shift\+)?F\d+$/.test(k)) { toast('Use Ctrl or Alt together with another key, so typing is not disturbed.', 'error'); return; }
      const other = COMMANDS.find((c) => c.id !== rec && keyOf(c) === k); if (other) { toast(`${k} already belongs to "${other.name}".`, 'error'); return; }
      setRec(''); void saveSettings({ shortcuts: { ...s.shortcuts, [rec]: k } });
    };
    window.addEventListener('keydown', key, true); return () => window.removeEventListener('keydown', key, true);
  }, [rec, s.shortcuts]);
  const reset = (id: string) => { const x = { ...s.shortcuts }; delete x[id]; void saveSettings({ shortcuts: x }); };
  return <><h2>Keyboard</h2><p className="dim">Click a shortcut and press the new keys. Escape cancels.</p>
    <div className="rows" data-recording={rec || undefined}>{COMMANDS.map((c) => { const k = keyOf(c); return <div key={c.id} className="row"><span className="grow">{c.name}</span>{c.id === 'rescue' ? <kbd title="Always the same, so a theme that went wrong can be undone">{k}</kbd> : <><button className={`keycap ${rec === c.id ? 'on' : ''}`} aria-label={`Change the shortcut for ${c.name}, now ${k || 'none'}`} onClick={() => setRec(rec === c.id ? '' : c.id)}>{rec === c.id ? 'Press keys' : k || 'None'}</button>{k && <button className="ghost" aria-label={`Remove the shortcut for ${c.name}`} title="No shortcut" onClick={() => void saveSettings({ shortcuts: { ...s.shortcuts, [c.id]: '' } })}><X size={13} /></button>}<Reset name={c.name} on={c.id in s.shortcuts ? () => reset(c.id) : undefined} /></>}</div>; })}</div></>;
}

function Data() {
  const [parts, setParts] = useState<StoragePart[] | null>(null); const [ask, setAsk] = useState<StoragePart | 'archive' | null>(null); const load = () => void attempt(() => api.storage()).then((l) => l && setParts(l)); useEffect(load, []);
  const WHY: Record<string, string> = { backups: 'File changes of the assistant can then no longer be undone. The files themselves stay as they are.', index: 'It is built again when you next ask something in a project.', logs: 'Only technical notes about the AI runtime are removed.' };
  return <><h2>Data</h2><p className="dim">Everything Hearth stores is on this computer. Nothing is sent anywhere, and there are no usage statistics.</p>
    <div className="rows">{!parts ? <div className="dim">Measuring</div> : parts.map((p) => <div key={p.id} className="row"><div className="grow"><p>{p.name}</p><button className="link small plain clip" title="Show in folder" style={{ maxWidth: '100%', color: 'var(--faint)' }} onClick={() => void native.showPath(p.path)}>{p.path}</button></div><span className="num dim">{bytes(p.bytes)}</span>{p.clearable && <button className="btn small" disabled={!p.bytes} onClick={() => setAsk(p)}>Clear</button>}</div>)}</div>
    <div className="line"><div><b style={{ fontWeight: 550 }}>Save all conversations</b><p className="small dim">One file with every message, for a backup or another computer. It is not encrypted.</p></div><button className="btn small" onClick={() => void attempt(async () => { const f = await native.saveText(`Hearth conversations ${new Date().toISOString().slice(0, 10)}.json`, await api.exportAll(), 'Hearth conversations'); if (f) toast(`Saved to ${f}`); })}>Save</button></div>
    <div className="line"><div><b style={{ fontWeight: 550 }}>Bring conversations back</b><p className="small dim">Adds the conversations of such a file as new ones. Nothing you have is changed.</p></div><button className="btn small" onClick={() => void attempt(async () => { const t = await native.openText('Hearth conversations', 'json', true); if (t) { const n = await api.importConversations(t); await refreshList(); toast(`${n} conversation${n === 1 ? '' : 's'} added.`); } })}>Choose a file</button></div>
    <div className="line"><div><b style={{ fontWeight: 550 }}>Delete the archive</b><p className="small dim">Removes all archived conversations for good.</p></div><button className="btn small danger" onClick={() => setAsk('archive')}>Delete</button></div>
    {ask && <Dialog title={ask === 'archive' ? 'Delete all archived conversations?' : `Clear "${ask.name}"?`} onClose={() => setAsk(null)}><p className="dim">{ask === 'archive' ? 'They cannot be brought back unless you saved them before.' : WHY[ask.id]}</p><div className="row" style={{ justifyContent: 'flex-end' }}><button className="btn" onClick={() => setAsk(null)}>Cancel</button><button className="btn danger" onClick={async () => { setAsk(null); if (ask === 'archive') { const n = await attempt(() => api.deleteArchived()); if (n !== undefined) toast(n ? `${n} conversation${n === 1 ? '' : 's'} deleted.` : 'The archive is empty.'); await refreshList(); } else await attempt(() => api.clearStorage(ask.id)); load(); }}>{ask === 'archive' ? 'Delete' : 'Clear'}</button></div></Dialog>}
  </>;
}

function Permissions() {
  const s = useStore((x) => x.settings)!;
  return <><h2>Permissions</h2>
    <div className="field"><label htmlFor="pm">New conversations start with</label><select id="pm" value={s.mode} onChange={(e) => void saveSettings({ mode: e.target.value as typeof s.mode })}><option value="auto">Work freely in the workspace</option><option value="full">Full autonomy, without questions or limits</option><option value="ask">Ask before changes</option><option value="readonly">Read only</option></select></div>
    <Toggle label="Internet access" hint="Web search, reading pages and downloads. Programs the assistant starts can still use the network by themselves." value={s.internet} onChange={(v) => void saveSettings({ internet: v })} />
    <Toggle label="Show the assistant's browser window" hint="It always uses an empty profile without your logins." value={s.browserVisible} onChange={(v) => void saveSettings({ browserVisible: v })} />
    <div className="field"><span className="label">Other folders the assistant may use</span><div className="rows">{s.extraFolders.map((f) => <div key={f} className="row"><span className="grow clip">{f}</span><button className="ghost" aria-label={`Remove ${f}`} onClick={() => void saveSettings({ extraFolders: s.extraFolders.filter((x) => x !== f) })}><X size={14} /></button></div>)}{!s.extraFolders.length && <div className="small dim">None. Only the workspace of each conversation.</div>}</div><div><button className="btn small" onClick={async () => { const d = await native.pickFolder('Choose a folder'); if (d) await saveSettings({ extraFolders: [...new Set([...s.extraFolders, d])] }); }}>Add a folder</button></div></div>
    <section className="col"><h3 className="cap">Single tools</h3><p className="small dim">Make the rules stricter for a tool. The safety questions below always stay.</p><ToolRules value={s.toolRules} onChange={(toolRules) => void saveSettings({ toolRules })} /></section>
    <div className="field"><span className="label">Always asked, except with full autonomy</span><p className="small dim">Deleting files, administrator rights, installing software, changing the registry or services, git commands that discard work, uploading data, running downloaded programs, and files that hold credentials.</p></div>
    <div className="field"><span className="label">Never done</span><p className="small dim">Formatting drives, changing boot settings, {WINDOWS ? 'deleting backups made by Windows, switching off virus protection,' : 'writing directly to a drive, deleting your home folder or folders of the system,'} and typing passwords into websites.</p></div>
  </>;
}

function Memories() {
  const s = useStore((x) => x.settings)!; const projects = useStore((x) => x.projects); const [list, setList] = useState<Memory[]>([]); const [edit, setEdit] = useState<{ id?: string; category: MemoryCategory; projectId: string | null; content: string } | null>(null);
  const load = async () => setList((await attempt(() => api.listMemories())) ?? []); useEffect(() => void load(), []);
  return <><h2>Memory</h2>
    <Toggle label="Remember things between conversations" hint="Stored only on this computer. A few matching memories are sent with each message." value={s.memoryEnabled} onChange={(v) => void saveSettings({ memoryEnabled: v })} />
    <div><button className="btn small" onClick={() => setEdit({ category: 'preference', projectId: null, content: '' })}>Add a memory</button></div>
    <div className="rows">{list.map((m) => <div key={m.id} className="row"><div className="grow"><p>{m.content}</p><span className="small faint">{CATEGORY[m.category]}{m.projectId && `, ${projects.find((p) => p.id === m.projectId)?.name ?? 'project'}`}, {ago(m.updatedAt)}</span></div><button className="ghost" onClick={() => setEdit(m)}>Edit</button><button className="ghost" aria-label="Delete memory" onClick={async () => { await attempt(() => api.deleteMemory(m.id)); await load(); }}><Trash2 size={13} /></button></div>)}{!list.length && <div className="small dim">Nothing is stored yet.</div>}</div>
    {edit && <MemoryDialog start={edit} onClose={() => { setEdit(null); void load(); }} />}
  </>;
}

function Scheduled() {
  const [list, setList] = useState<Schedule[]>([]); const conversations = useStore((x) => x.conversations);
  const load = async () => setList((await attempt(() => api.listSchedules())) ?? []);
  useEffect(() => { void load(); window.addEventListener('schedules', load); return () => window.removeEventListener('schedules', load); }, []);
  return <><h2>Scheduled</h2>
    <p className="small dim">Reminders and tasks the assistant set up after asking you. They happen only while Hearth is open. A reminder that was missed is shown when Hearth starts; a task that is more than 12 hours late is skipped, and you are told.</p>
    <div className="rows">{list.map((s) => <div key={s.id} className="row"><div className="grow"><p>{describe(s)}</p><span className="small faint">Next: {localTime(s.nextRun)}{s.kind === 'task' && s.conversationId && `, in "${conversations.find((c) => c.id === s.conversationId)?.title ?? 'a conversation'}"`}</span></div><button className="ghost" aria-label="Remove schedule" onClick={async () => { await attempt(() => api.deleteSchedule(s.id)); await load(); }}><Trash2 size={13} /></button></div>)}{!list.length && <div className="small dim">Nothing is scheduled. Ask in a chat, for example "remind me at 17:00 to call the bakery".</div>}</div>
  </>;
}

/** Splits a command line into arguments, respecting double quotes. */
const split = (s: string) => [...s.matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2]);
const join = (a: string[]) => a.map((x) => (/\s/.test(x) || !x ? `"${x}"` : x)).join(' ');
function Tools() {
  const [servers, setServers] = useState<McpServerState[]>([]); const [custom, setCustom] = useState<CustomTool[]>([]); const [tools, setTools] = useState<{ name: string; description: string }[]>([]);
  const [mcp, setMcp] = useState<{ id?: string; name: string; transport: 'stdio' | 'http'; command: string; args: string; env: string; url: string; approvedTools: string[] } | null>(null); const [tool, setTool] = useState<(Omit<CustomTool, 'parameters'> & { params: string }) | null>(null); const [saving, setSaving] = useState(false);
  const load = async () => { setServers((await attempt(() => api.listMcp())) ?? []); setCustom((await attempt(() => api.listCustomTools())) ?? []); setTools((await attempt(() => api.listTools())) ?? []); };
  useEffect(() => { void load(); const l = (e: Event) => setServers((e as CustomEvent<McpServerState[]>).detail); window.addEventListener('mcp', l); return () => window.removeEventListener('mcp', l); }, []);
  const toggle = (x: McpServerState, enabled: boolean) => void attempt(() => api.saveMcp({ id: x.id, name: x.name, transport: x.transport, command: x.command, args: x.args, env: x.env, url: x.url, approvedTools: x.approvedTools, enabled })).then(load);
  const saveMcp = async () => { const m = mcp!; setSaving(true); const r = await attempt(() => api.saveMcp({ id: m.id, name: m.name, transport: m.transport, command: m.command.trim(), args: split(m.args), env: Object.fromEntries(m.env.split('\n').filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()])), url: m.url.trim(), approvedTools: m.approvedTools, enabled: true })); setSaving(false); if (r) { setMcp(null); await load(); } };
  const saveTool = async () => { const t = tool!; setSaving(true); try { await api.saveCustomTool({ id: t.id, name: t.name.trim(), description: t.description.trim(), command: t.command, enabled: t.enabled, parameters: t.params.split('\n').filter((l) => l.trim()).map((l) => { const i = l.indexOf(':'); return { name: (i < 0 ? l : l.slice(0, i)).trim(), description: i < 0 ? '' : l.slice(i + 1).trim() }; }) }); setTool(null); await load(); } catch (e) { toast((e as Error).message, 'error'); } setSaving(false); };
  return <><h2>Tools and MCP</h2>
    <div className="field"><div className="line"><div><span className="label" style={{ fontWeight: 550 }}>MCP servers</span><p className="small dim">Programs that give the assistant more tools. They run outside Hearth, so only add ones you trust.</p></div><button className="btn small" onClick={() => setMcp({ name: '', transport: 'stdio', command: '', args: '', env: '', url: '', approvedTools: [] })}><Plug size={13} />Add</button></div>
      <div className="rows">{servers.map((x) => <div key={x.id} className="col"><div className="row"><i className={`dot ${x.status === 'connected' ? 'ok' : x.status === 'connecting' ? 'run' : x.status === 'error' ? 'bad' : ''}`} /><span className="grow clip" style={{ fontWeight: 550 }}>{x.name}</span><span className="small faint">{{ off: 'Off', connecting: 'Connecting', connected: 'Connected', error: 'Error' }[x.status]}</span>{x.enabled && <button className="ghost" onClick={() => void attempt(() => api.reconnectMcp(x.id))}>Reconnect</button>}<button className="ghost" onClick={() => setMcp({ id: x.id, name: x.name, transport: x.transport, command: x.command, args: join(x.args), env: Object.entries(x.env).map(([k, v]) => `${k}=${v}`).join('\n'), url: x.url, approvedTools: x.approvedTools })}>Edit</button><button className="ghost" aria-label={`Remove ${x.name}`} onClick={() => void attempt(() => api.deleteMcp(x.id)).then(load)}><Trash2 size={13} /></button><input type="checkbox" className="switch" aria-label={`Use ${x.name}`} checked={x.enabled} onChange={(e) => toggle(x, e.target.checked)} /></div>
        {x.error && <p className="small" style={{ color: 'var(--bad)', whiteSpace: 'pre-wrap' }}>{x.error}</p>}
        {x.tools.length > 0 && <><p className="small dim">Switch on only the tools you need. The assistant cannot see the others.</p>{x.tools.map((t) => <label key={t.name} className="line small"><div><span className="mono">{t.name}</span> <span className="faint">{t.description.slice(0, 160)}</span></div><input type="checkbox" className="switch" checked={t.approved} onChange={(e) => void attempt(() => api.approveMcpTool(x.id, t.name, e.target.checked))} /></label>)}</>}</div>)}{!servers.length && <div className="small dim">No servers yet.</div>}</div></div>
    <div className="field"><div className="line"><div><span className="label" style={{ fontWeight: 550 }}>Your own tools</span><p className="small dim">{SHELL} commands the assistant can use by name.</p></div><button className="btn small" onClick={() => setTool({ id: '', name: '', description: '', command: '', enabled: true, params: '' })}>Add</button></div>
      <div className="rows">{custom.map((t) => <div key={t.id} className="row"><div className="grow"><span className="mono">{t.name}</span><p className="small dim">{t.description}</p></div><button className="ghost" onClick={() => setTool({ ...t, params: t.parameters.map((p) => `${p.name}: ${p.description}`).join('\n') })}>Edit</button><button className="ghost" aria-label={`Delete ${t.name}`} onClick={() => void attempt(() => api.deleteCustomTool(t.id)).then(load)}><Trash2 size={13} /></button><input type="checkbox" className="switch" aria-label={`Use ${t.name}`} checked={t.enabled} onChange={(e) => void attempt(() => api.saveCustomTool({ ...t, enabled: e.target.checked })).then(load)} /></div>)}{!custom.length && <div className="small dim">None yet.</div>}</div></div>
    <details><summary className="small dim" style={{ cursor: 'pointer' }}>All {tools.length} tools available now</summary><div className="rows" style={{ marginTop: 10 }}>{tools.map((t) => <div key={t.name}><span className="mono">{t.name}</span><p className="small dim">{t.description}</p></div>)}</div></details>
    {mcp && <Dialog title={mcp.id ? 'Edit MCP server' : 'Add MCP server'} onClose={() => setMcp(null)}>
      <div className="field"><label htmlFor="mn">Name</label><input id="mn" value={mcp.name} onChange={(e) => setMcp({ ...mcp, name: e.target.value })} /></div><div className="field"><label htmlFor="mt">Type</label><select id="mt" value={mcp.transport} onChange={(e) => setMcp({ ...mcp, transport: e.target.value as 'stdio' | 'http' })}><option value="stdio">Program on this computer</option><option value="http">Web address</option></select></div>
      {mcp.transport === 'stdio' ? <><div className="field"><label htmlFor="mc">Program</label><input id="mc" value={mcp.command} placeholder={WINDOWS ? 'npx.cmd' : 'npx'} onChange={(e) => setMcp({ ...mcp, command: e.target.value })} /></div><div className="field"><label htmlFor="ma">Arguments</label><input id="ma" value={mcp.args} placeholder='-y @modelcontextprotocol/server-everything' onChange={(e) => setMcp({ ...mcp, args: e.target.value })} /></div><div className="field"><label htmlFor="me">Environment variables</label><textarea id="me" rows={3} value={mcp.env} placeholder="NAME=value, one per line" onChange={(e) => setMcp({ ...mcp, env: e.target.value })} /><p className="small faint">Given to this server only and never shown to the model. They are stored encrypted with your user account{LINUX && '. That needs a password store such as GNOME Keyring or KWallet'}.</p></div></> : <div className="field"><label htmlFor="mu">Address</label><input id="mu" value={mcp.url} placeholder="http://localhost:3001/mcp" onChange={(e) => setMcp({ ...mcp, url: e.target.value })} /></div>}
      <div className="row" style={{ justifyContent: 'flex-end' }}><button className="btn" onClick={() => setMcp(null)}>Cancel</button><button className="btn primary" disabled={saving || !mcp.name.trim()} onClick={() => void saveMcp()}>{saving ? 'Connecting' : 'Save and connect'}</button></div></Dialog>}
    {tool && <Dialog title={tool.id ? 'Edit tool' : 'New tool'} onClose={() => setTool(null)}>
      <div className="field"><label htmlFor="tn">Name</label><input id="tn" value={tool.name} placeholder="convert_video" onChange={(e) => setTool({ ...tool, name: e.target.value })} /></div><div className="field"><label htmlFor="td">When should the assistant use it?</label><input id="td" value={tool.description} onChange={(e) => setTool({ ...tool, description: e.target.value })} /></div>
      <div className="field"><label htmlFor="tx">Values it needs</label><textarea id="tx" rows={2} value={tool.params} placeholder="path: the video file" onChange={(e) => setTool({ ...tool, params: e.target.value })} /></div><div className="field"><label htmlFor="tc">{SHELL} command</label><textarea id="tc" rows={4} className="mono" value={tool.command} placeholder="ffmpeg -i $path out.mp4" onChange={(e) => setTool({ ...tool, command: e.target.value })} /><p className="small faint">Each value is available as a variable with the same name.</p></div>
      <div className="row" style={{ justifyContent: 'flex-end' }}><button className="btn" onClick={() => setTool(null)}>Cancel</button><button className="btn primary" disabled={saving} onClick={() => void saveTool()}>Save</button></div></Dialog>}
  </>;
}

function Log() {
  const [list, setList] = useState<LogEntry[]>([]); useEffect(() => { void attempt(() => api.listLogs()).then((l) => l && setList(l)); }, []);
  return <><h2>Activity log</h2><p className="dim small">The last 300 tool calls in all conversations. Known credential formats are removed.</p><div className="rows">{list.map((l) => <div key={l.id} className="row small"><i className={`dot ${l.ok ? 'ok' : 'bad'}`} /><span className="grow clip mono" title={l.detail}>{l.detail}</span><span className="faint">{l.decision}</span><span className="faint" title={new Date(l.createdAt).toLocaleString()}>{ago(l.createdAt)}</span></div>)}{!list.length && <div className="small dim">Nothing has happened yet.</div>}</div></>;
}

function About() {
  const [i, setI] = useState<{ version: string; electron: string; dataDir: string } | null>(null); useEffect(() => void native.info().then(setI), []);
  return <><h2>About</h2><p>Hearth {i?.version}</p><p className="dim">A private assistant that runs on your own computer. Models run locally through Ollama.</p><Updates />{i && <div className="field"><span className="label">Your data</span><p className="small dim">Conversations, memories, settings and undo copies are in {i.dataDir}</p><div><button className="btn small" onClick={() => void attempt(() => native.openFolder(i.dataDir))}>Open data folder</button></div></div>}<p className="small dim">Hearth is free software under the MIT license. The licenses of the parts made by others are in THIRD_PARTY_NOTICES.txt in the folder of the program.</p></>;
}

function Media() {
  const s = useStore((x) => x.settings)!; const { voices, reading } = useVoice(); const [busy, setBusy] = useState(''); const test = async (w: 'image' | 'speech') => { setBusy(w); const t = await attempt(() => api.testMedia(w)); setBusy(''); if (t) toast(t); };
  const Test = ({ w }: { w: 'image' | 'speech' }) => <button className="btn small" disabled={!!busy} onClick={() => void test(w)}>{busy === w ? 'Trying it' : 'Try it'}</button>;
  return <><h2>Pictures and speech</h2><p className="dim">All of this happens on your computer. Addresses on the internet are refused, so nothing leaves it.</p>
    <Pictures />
    <section className="col"><details open={!!s.imageUrl}><summary>Use another picture program instead</summary><div className="col" style={{ marginTop: 10 }}><Text id="iu" label="Address of a picture service" placeholder="http://127.0.0.1:7860" hint="For example Stable Diffusion WebUI Forge started with --api, or any local server with the OpenAI address /v1/images/generations." value={s.imageUrl} onSave={(v) => void saveSettings({ imageUrl: v.trim() })} />
      {s.imageUrl && <><div className="two"><div className="field"><span className="label">Kind of service</span><Segments label="Kind of service" value={s.imageApi} options={{ openai: 'OpenAI addresses', webui: 'Stable Diffusion WebUI' }} onChange={(imageApi) => void saveSettings({ imageApi })} /></div><Text id="im" label="Model" hint="Empty for the one that is loaded." value={s.imageModel} onSave={(v) => void saveSettings({ imageModel: v.trim() })} /></div><div className="row"><Test w="image" /><span className="small faint">Makes one small picture. It shares the graphics card with the chat model, so both can become slower.</span></div></>}</div></details></section>
    <section className="col"><h3>Read aloud</h3>{voices.length ? <><div className="two"><div className="field"><label htmlFor="vo">Voice</label><select id="vo" value={s.voice} onChange={(e) => void saveSettings({ voice: e.target.value })}><option value="">Standard voice</option>{voices.map((v) => <option key={v.name} value={v.name}>{v.name.replace(/^Microsoft /, '').replace(/ Desktop/, '')}</option>)}</select></div><Range label="Speed" value={s.voiceRate} min={0.5} max={2} step={0.1} unit="×" onChange={(v) => void saveSettings({ voiceRate: v })} /></div>
      <div className="row"><button className="btn small" onClick={() => (reading ? stopReading() : read('test', 'This is how your answers sound.'))}>{reading ? 'Stop' : 'Listen'}</button><span className="small faint">{WINDOWS ? 'More voices: Windows settings, Time and language, Speech.' : LINUX ? 'The voices come from Speech Dispatcher.' : 'More voices: System settings, Accessibility.'}</span></div></> : <p className="small dim">No voices are installed. {WINDOWS ? 'Add one in the Windows settings under Time and language, Speech.' : 'Install Speech Dispatcher and a voice such as eSpeak NG with the package manager of your system.'}</p>}</section>
    <Speech /><section className="col"><h3>Another speech program</h3><Text id="sp" label="Address of a speech service" placeholder="http://127.0.0.1:8080" hint="Optional, used instead of the built-in speech recognition. For example the server of whisper.cpp, or any local server with the OpenAI address /v1/audio/transcriptions." value={s.speechUrl} onSave={(v) => void saveSettings({ speechUrl: v.trim() })} />
      {s.speechUrl && <><Text id="sm" label="Model" hint="Only needed when the service has several." value={s.speechModel} onSave={(v) => void saveSettings({ speechModel: v.trim() })} /><div className="row"><Test w="speech" /><span className="small faint">Adds a microphone below the message field, and the assistant can write down audio files.</span></div></>}</section></>;
}
const VIEW = { general: General, answers: Answers, keys: Shortcuts, data: Data, permissions: Permissions, memory: Memories, scheduled: Scheduled, tools: Tools, media: Media, remote: RemoteSettings, status: PcStatus, log: Log, about: About } as Record<string, () => React.ReactNode>;
export function SettingsDialog() {
  const tab = useStore((s) => s.settingsTab)!; const View = VIEW[tab] ?? General; const close = () => useStore.setState({ settingsTab: null });
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !(e.target as HTMLElement).closest?.('.dialog')) close(); }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, []);
  return <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) { (document.activeElement as HTMLElement)?.blur(); close(); } }}><div className="modal settings" role="dialog" aria-modal="true" aria-label="Settings">
    <div className="tabs"><h2>Settings</h2>{TABS.map(([id, t]) => <button key={id} className={`item ${tab === id ? 'active' : ''}`} onClick={() => useStore.setState({ settingsTab: id })}>{t}</button>)}</div>
    <div className="tab-body" key={tab}><button className="ghost" aria-label="Close settings" style={{ position: 'absolute', right: 14, top: 14, zIndex: 2 }} onClick={close}><X size={16} /></button><View /></div></div></div>;
}
