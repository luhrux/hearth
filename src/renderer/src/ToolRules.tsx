import { useEffect, useState } from 'react';
import type { ToolRule } from '@shared/types';
import { api, SHELL } from './api';

const GROUPS: [string, string[]][] = [
  ['Files', ['list_dir', 'read_file', 'write_file', 'edit_file', 'search_files', 'manage_path', 'project_overview', 'search_project']], ['Documents and data', ['read_document', 'create_document', 'edit_document', 'sqlite_query', 'view_image', 'create_chart', 'generate_image', 'transcribe_audio']], ['Your computer', ['clipboard', 'screenshot']], ['Commands', ['run_command', 'process']], ['Internet', ['web_search', 'web_fetch', 'browser']], ['Memory', ['remember', 'recall']],
];
/** The plan and questions to the user belong to how the assistant works, so they cannot be switched off. */
const FIXED = new Set(['update_plan', 'ask_user']);
/** Names and short explanations for people. The descriptions of the tools themselves are written for the model. */
const WORDS: Record<string, [string, string]> = {
  list_dir: ['List folders', 'See which files and folders exist'], read_file: ['Read files', 'Read text files'], write_file: ['Create files', 'Create files or replace them completely'], edit_file: ['Edit files', 'Change parts of existing files'], search_files: ['Search files', 'Find files by name or by text inside them'], manage_path: ['Move and delete', 'Create folders, move, copy, rename, or put something into the recycle bin'], project_overview: ['Look over a project', 'Languages, scripts, dependencies and Git state'], search_project: ['Search the project', 'Find the parts of a project that belong to a topic'],
  read_document: ['Read documents', 'PDF, Word, Excel and similar files'], create_document: ['Create documents', 'PDF, Word, PowerPoint and Excel files'], edit_document: ['Change documents', 'Word and Excel files, keeping their formatting'], sqlite_query: ['Read databases', 'Look into SQLite files and change them'], view_image: ['Look at pictures', 'Open a picture or screenshot, for models that see'], generate_image: ['Create pictures', 'With the built-in picture generator or your own picture program'], create_chart: ['Draw charts', 'Bar, line and pie charts as pictures'], clipboard: ['Clipboard', 'Copy results for you, and read what you copied after asking'], screenshot: ['Look at your screen', 'After asking, for models that see'], transcribe_audio: ['Write down speech', 'Through your own local speech service'],
  run_command: ['Run commands', `${SHELL}, Git, package managers, tests and other programs`], process: ['Background programs', 'Start, watch and stop programs such as servers'], web_search: ['Search the web', 'Send a search to a search engine'], web_fetch: ['Read web pages', 'Load a page or file from the internet'], browser: ['Use a browser', 'Open, click and test pages in a separate browser'], remember: ['Remember', 'Save something to the memory'], recall: ['Look in the memory', 'Find saved memories and earlier conversations'],
};
export const toolName = (n: string) => { if (WORDS[n]) return WORDS[n][0]; const t = n.replace(/^mcp_/, '').replace(/_/g, ' '); return t[0].toUpperCase() + t.slice(1); };

export function ToolRules({ value, onChange, inherited }: { value: Record<string, ToolRule>; onChange: (v: Record<string, ToolRule>) => void; inherited?: Record<string, ToolRule> }) {
  const [tools, setTools] = useState<{ name: string; description: string; readOnly: boolean }[]>([]); useEffect(() => { void api.listTools().then(setTools, () => undefined); }, []);
  const known = new Set(GROUPS.flatMap(([, l]) => l)); const rest = tools.filter((t) => !known.has(t.name) && !FIXED.has(t.name)).map((t) => t.name); const WORD = { ask: 'asks every time', off: 'switched off' };
  const set = (name: string, r: string) => { const v = { ...value }; if (r) v[name] = r as ToolRule; else delete v[name]; onChange(v); };
  return <div className="col" style={{ gap: 18 }}>{([...GROUPS, ['Your own tools and MCP', rest]] as [string, string[]][]).map(([title, names]) => { const list = names.map((n) => tools.find((t) => t.name === n)).filter((t) => t !== undefined); return list.length > 0 && <div key={title}><b className="small dim">{title}</b>{list.map((t) => (
    <div key={t.name} className="rule"><div className="grow"><span>{toolName(t.name)}</span><p className="small faint clip" title={t.description}>{WORDS[t.name]?.[1] ?? t.description}</p></div><select aria-label={`Rule for ${toolName(t.name)}`} value={value[t.name] ?? ''} onChange={(e) => set(t.name, e.target.value)}><option value="">{inherited?.[t.name] ? `As in the settings (${WORD[inherited[t.name]]})` : 'Normal rules'}</option><option value="ask">Ask every time</option><option value="off">Switched off</option></select></div>))}</div>; })}</div>;
}
