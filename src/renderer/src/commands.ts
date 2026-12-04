import { isBusy } from '@shared/types';
import { api, native } from './api';
import { change, resetLook, useLook } from './look';
import { attempt, newChat, open, refreshList, showModels, toast, useStore } from './store';

export interface Command { id: string; name: string; key: string; run: () => void; /** Hidden in the list while it makes no sense. */ when?: () => boolean }
const get = useStore.getState; const set = useStore.setState;
const here = () => get().view === 'chat' && !!get().current; const busy = () => here() && isBusy(get().current);

// --- Side panels. A window that is too narrow shows them only for a moment, without changing the saved layout.

export const STUDIO = 344;
export function sides(width: number, studio: boolean) {
  const { layout: l } = useLook.getState().a; const s = get(); const room = width - (studio ? STUDIO : 0); const wide = room - l.sidebar.width >= 420; const sidebar = wide ? l.sidebar.visible : s.peek.sidebar;
  const fits = room - (wide && l.sidebar.visible ? l.sidebar.width : 0) - l.panel.width >= 440; const panel = here() && (fits ? l.panel.visible : s.peek.panel);
  return { sidebar, sidebarOver: !wide, panel, panelOver: !fits };
}
export function toggleSide(which: 'sidebar' | 'panel') {
  const now = sides(window.innerWidth, useLook.getState().studio);
  if (now[`${which}Over`]) set((s) => ({ peek: { ...s.peek, [which]: !s.peek[which] } })); else change((a) => { a.layout[which].visible = !a.layout[which].visible; }, `toggle-${which}`);
}

export async function saveConversation(id: string, format: 'md' | 'json') {
  await attempt(async () => { const f = await api.exportConversation(id, format); const p = await native.saveText(f.name, f.text, format === 'md' ? 'Markdown' : 'Hearth conversations'); if (p) toast(`Saved to ${p}`); });
}
export async function pause() { const c = get().current; if (!c) return; if (c.status === 'paused') await attempt(() => api.resume(c.id)); else if (c.status === 'running') { set({ pausing: true }); await attempt(() => api.pause(c.id)); } }

export const COMMANDS: Command[] = [
  { id: 'palette', name: 'Search commands and conversations', key: 'Ctrl+K', run: () => set((s) => ({ palette: !s.palette })) },
  { id: 'new', name: 'New conversation', key: 'Ctrl+N', run: () => void newChat() },
  { id: 'search', name: 'Search in all conversations', key: 'Ctrl+Shift+F', run: () => { if (!sides(window.innerWidth, useLook.getState().studio).sidebar) toggleSide('sidebar'); setTimeout(() => document.getElementById('search')?.focus(), 30); } },
  { id: 'find', name: 'Find in this conversation', key: 'Ctrl+F', run: () => { if (here()) { set((s) => ({ find: s.find ?? '' })); setTimeout(() => document.getElementById('find')?.focus(), 30); } }, when: here },
  { id: 'stop', name: 'Stop the assistant', key: 'Ctrl+.', run: () => { const c = get().current; if (busy() && c) void attempt(() => api.stop(c.id)); }, when: busy },
  { id: 'pause', name: 'Pause or continue the assistant', key: 'Ctrl+Shift+P', run: () => void pause(), when: () => here() && ['running', 'paused'].includes(get().current!.status) },
  { id: 'sidebar', name: 'Show or hide the sidebar', key: 'Ctrl+B', run: () => toggleSide('sidebar') },
  { id: 'panel', name: 'Show or hide the activity panel', key: 'Ctrl+J', run: () => toggleSide('panel'), when: here },
  { id: 'models', name: 'Open models', key: 'Ctrl+M', run: () => showModels() },
  { id: 'look', name: 'Change the appearance', key: 'Ctrl+Shift+A', run: () => useLook.setState((s) => ({ studio: !s.studio })) },
  { id: 'settings', name: 'Open settings', key: 'Ctrl+,', run: () => set({ settingsTab: 'general' }) },
  { id: 'favorite', name: 'Add to or remove from favorites', key: 'Ctrl+D', run: () => { const c = get().current; if (here() && c) void attempt(() => api.updateConversation(c.id, { favorite: !c.favorite })); }, when: here },
  { id: 'archive', name: 'Archive this conversation', key: '', run: () => { const c = get().current; if (here() && c) void archive(c.id, !c.archived); }, when: here },
  { id: 'save', name: 'Save this conversation as a document', key: 'Ctrl+S', run: () => { const c = get().current; if (here() && c) void saveConversation(c.id, 'md'); }, when: here },
  // This one cannot be changed, so a theme that went wrong can always be undone.
  { id: 'rescue', name: 'Return to the standard appearance', key: 'Ctrl+Alt+0', run: () => { resetLook(); toast('The standard appearance is back. Your own themes are kept.'); } },
];
export async function archive(id: string, on: boolean) {
  const c = await attempt(() => api.updateConversation(id, { archived: on })); if (!c) return; if (on && get().current?.id === id) await open(null); await refreshList(); toast(on ? 'Moved to the archive.' : 'Back in your conversations.');
}

export const keyOf = (c: Command) => (c.id === 'rescue' ? c.key : get().settings?.shortcuts[c.id] ?? c.key);
export function pressed(e: KeyboardEvent): string {
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return ''; const digit = /^Digit(\d)$/.exec(e.code)?.[1]; const k = digit ?? (e.key === ' ' ? 'Space' : e.key.length === 1 ? e.key.toUpperCase() : e.key);
  return `${e.ctrlKey ? 'Ctrl+' : ''}${e.altKey ? 'Alt+' : ''}${e.shiftKey ? 'Shift+' : ''}${e.metaKey ? 'Win+' : ''}${k}`;
}
export function onKey(e: KeyboardEvent) {
  if (e.defaultPrevented || e.repeat || !get().settings?.setupDone || document.querySelector('[data-recording]')) return; const k = pressed(e); if (!k) return; const c = COMMANDS.find((x) => keyOf(x) === k); if (!c) return;
  if (c.id !== 'rescue' && c.id !== 'palette' && document.querySelector('.overlay')) return; e.preventDefault(); c.run();
}
