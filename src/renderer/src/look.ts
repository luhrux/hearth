import { create } from 'zustand';
import { activeTheme, allThemes, cleanAppearance, COLORS, defaultAppearance, isBuiltIn, newId, onColor, THEMES, WORKSPACES, type Appearance, type ColorKey, type Layout, type Theme } from '@shared/appearance';
import { api, native } from './api';

interface LookState { a: Appearance; systemDark: boolean; past: Appearance[]; future: Appearance[]; studio: boolean; studioTab: string; cssPaused: boolean; cssNotes: string[] }
const media = window.matchMedia('(prefers-color-scheme: dark)');
export const useLook = create<LookState>(() => ({ a: defaultAppearance(), systemDark: media.matches, past: [], future: [], studio: false, studioTab: 'theme', cssPaused: false, cssNotes: [] }));
const get = useLook.getState; const set = useLook.setState;
export const useTheme = () => useLook((s) => activeTheme(s.a, s.systemDark));
export const useLayout = () => useLook((s) => s.a.layout);

// --- Changing. Everything goes through change(), so every step can be undone.

let lastKey = ''; let lastTime = 0; let saver: ReturnType<typeof setTimeout> | undefined;
function store(a: Appearance) {
  apply(); clearTimeout(saver); saver = setTimeout(() => void api.saveAppearance(a).catch(() => undefined), 250);
}
/** Dragging a slider makes many changes with the same key, which count as one step for undo. */
export function change(fn: (draft: Appearance) => void, key = '') {
  const before = get().a; const a = structuredClone(before); fn(a); const now = Date.now(); const same = key !== '' && key === lastKey && now - lastTime < 1200; lastKey = key; lastTime = now;
  set((s) => ({ a, past: same ? s.past : [...s.past.slice(-99), before], future: [] })); store(a);
}
export const undo = () => { const { past, future, a } = get(); const p = past.at(-1); if (!p) return; lastKey = ''; set({ a: { ...p, assets: a.assets }, past: past.slice(0, -1), future: [a, ...future] }); store(get().a); };
export const redo = () => { const { past, future, a } = get(); const n = future[0]; if (!n) return; lastKey = ''; set({ a: { ...n, assets: a.assets }, past: [...past, a], future: future.slice(1) }); store(get().a); };

const now = () => activeTheme(get().a, get().systemDark);
/** Built-in themes never change. The first edit makes a copy and continues with that. */
export function editTheme(fn: (t: Theme) => void, key = '') {
  change((a) => {
    const t = activeTheme(a, get().systemDark); let mine = a.themes.find((x) => x.id === t.id);
    if (!mine) { mine = { ...structuredClone(t), id: newId(), name: `${t.name} (my version)` }; a.themes.push(mine); if (a.dark === t.id) a.dark = mine.id; if (a.light === t.id) a.light = mine.id; }
    fn(mine);
  }, key);
}
export function chooseTheme(id: string) {
  change((a) => { const t = allThemes(a).find((x) => x.id === id); if (!t) return; a[t.base] = id; if (a.mode !== 'system' || (t.base === 'dark') !== get().systemDark) a.mode = t.base; });
}
export function duplicateTheme(id: string) { change((a) => { const t = allThemes(a).find((x) => x.id === id); if (!t) return; const c = { ...structuredClone(t), id: newId(), name: `${t.name} copy` }; a.themes.push(c); a[c.base] = c.id; }); }
export function deleteTheme(id: string) { change((a) => { a.themes = a.themes.filter((t) => t.id !== id); if (a.dark === id) a.dark = 'hearth-dark'; if (a.light === id) a.light = 'hearth-light'; }); }
/** The values a single setting returns to: those of the built-in theme with the same brightness. */
export const standard = (t: Theme) => THEMES.find((x) => x.base === t.base)!;
export const editLayout = (fn: (l: Layout) => void, key = '') => change((a) => { fn(a.layout); a.workspace = 'custom'; }, key);
export function chooseWorkspace(id: string) {
  const w = WORKSPACES.find((x) => x.id === id); if (!w) return;
  change((a) => {
    a.layout = structuredClone(w.layout); a.workspace = id; const t = activeTheme(a, get().systemDark); const mine = a.themes.find((x) => x.id === t.id);
    // A preset with its own spacing or width changes a copy, never a built-in theme or one the user made.
    if (w.look) { const c: Theme = { ...structuredClone(t), ...w.look, id: newId(), name: `${t.name} for ${w.name}` }; a.themes = a.themes.filter((x) => x.name !== c.name); a.themes.push(c); a[c.base] = c.id; } else if (mine && / for (Compact Mode|Research Workspace)$/.test(mine.name)) { const or = allThemes(a).find((x) => x.name === mine.name.replace(/ for (Compact Mode|Research Workspace)$/, '')); if (or) a[mine.base] = or.id; }
  });
}
export const resetLook = () => change((a) => { const d = defaultAppearance(); a.mode = d.mode; a.light = d.light; a.dark = d.dark; a.layout = d.layout; a.workspace = d.workspace; });

// --- Applying

const FALLBACK = "'Segoe UI', system-ui, sans-serif"; const fontName = (f: string) => (f === 'Inter' ? `'Inter Variable', ${FALLBACK}` : f === 'System' ? FALLBACK : /georgia|cambria|times/i.test(f) ? `'${f}', Georgia, serif` : `'${f}', ${FALLBACK}`);
const monoName = (f: string) => (f === 'JetBrains Mono' ? "'JetBrains Mono Variable', Consolas, monospace" : `'${f}', Consolas, monospace`);
export function variables(t: Theme): Record<string, string> {
  return {
    ...Object.fromEntries((Object.keys(COLORS) as ColorKey[]).map((k) => [`--${k}`, t.colors[k]])), '--on-accent': onColor(t.colors.accent), '--font': fontName(t.font), '--mono': monoName(t.mono), '--fs': `${t.fontSize}px`, '--d': String(t.density), '--r': `${t.radius}px`, '--bw': `${t.border}px`, '--sh': String(t.shadow),
    '--mo': String(t.motion), '--icon': String(t.iconSize), '--stroke': String(t.iconStroke), '--panel': `${Math.round(t.panelOpacity * 100)}%`, '--blur': `${t.blur}px`, '--thread': `${t.threadWidth}px`,
  };
}
let chrome = ''; const data = new Map<string, Promise<string>>();
const assetData = (id: string) => { let p = data.get(id); if (!p) { p = api.assetData(id).catch(() => ''); data.set(id, p); } return p; };

export function apply() {
  const { a, systemDark, cssPaused } = get(); const t = activeTheme(a, systemDark); const root = document.documentElement;
  for (const [k, v] of Object.entries(variables(t))) root.style.setProperty(k, v);
  Object.assign(root.dataset, { base: t.base, messages: t.messages, buttons: t.buttons, tools: t.tools, motion: t.motion === 0 ? 'off' : 'on', wall: t.wallpaper.asset ? 'on' : 'off' });
  void wallpaper(t); void fonts(a); customCss(t.cssOn && !cssPaused ? t.css : '');
  const c = `${t.colors.dim} ${t.colors.bg}`; if (c !== chrome) { chrome = c; void native.setChrome(t.colors.dim, t.colors.bg); }
}
async function wallpaper(t: Theme) {
  const s = document.documentElement.style; const w = t.wallpaper; s.setProperty('--wall-dim', String(w.dim)); s.setProperty('--wall-blur', `${w.blur}px`); s.setProperty('--wall-size', w.fit === 'tile' ? 'auto' : w.fit); s.setProperty('--wall-repeat', w.fit === 'tile' ? 'repeat' : 'no-repeat');
  const url = w.asset ? await assetData(w.asset) : ''; if (now().wallpaper.asset === w.asset) s.setProperty('--wall', url ? `url("${url}")` : 'none');
}
const loaded = new Set<string>();
async function fonts(a: Appearance) {
  for (const f of a.assets) if (f.kind === 'font' && !loaded.has(f.id)) { loaded.add(f.id); const url = await assetData(f.id); if (url) try { document.fonts.add(await new FontFace(f.name, `url("${url}")`).load()); } catch { loaded.delete(f.id); } }
}

/**
 * Custom CSS is read by the browser's own parser and only its plain rules are used again, inside a scope that leaves out the studio.
 * It cannot load anything from outside, because the content policy of the page forbids every other address.
 */
export function scopeCss(css: string): { css: string; notes: string[] } {
  const notes: string[] = []; if (!css.trim()) return { css: '', notes }; const sheet = new CSSStyleSheet(); sheet.replaceSync(css); const inside: string[] = []; const outside: string[] = [];
  for (const r of sheet.cssRules) {
    if (/url\(\s*["']?(?!data:)/i.test(r.cssText)) { notes.push(`Left out, because it loads a file: ${r.cssText.slice(0, 60)}`); continue; }
    if (r instanceof CSSKeyframesRule) outside.push(r.cssText); else if (r instanceof CSSStyleRule || r instanceof CSSMediaRule || r instanceof CSSSupportsRule || r instanceof CSSContainerRule) inside.push(r.cssText); else notes.push(`Left out, because it is not supported here: ${r.cssText.slice(0, 60)}`);
  }
  if (/@import/i.test(css)) notes.push('@import is not supported.'); if (!sheet.cssRules.length) notes.push('No complete rule was found.');
  return { css: `${outside.join('\n')}\n@scope (#root) to (.studio) {\n${inside.join('\n')}\n}`, notes };
}
let current = '';
function customCss(css: string) {
  if (css === current) return; current = css; let tag = document.getElementById('custom-css') as HTMLStyleElement | null;
  if (!css) { tag?.remove(); set({ cssNotes: [] }); return; }
  const r = scopeCss(css); if (!tag) { tag = document.createElement('style'); tag.id = 'custom-css'; document.head.append(tag); } tag.textContent = r.css; set({ cssNotes: r.notes });
}
/** While Hearth asks for approval, only its own styles count. A theme could otherwise hide or change what is being approved. */
export function pauseCss(on: boolean) { if (get().cssPaused !== on) { set({ cssPaused: on }); apply(); } }

export async function bootLook() {
  set({ a: cleanAppearance(await api.appearance()) }); apply();
  media.addEventListener('change', (e) => { set({ systemDark: e.matches }); apply(); });
}
export const reloadAssets = async () => { const a = await api.appearance(); set((s) => ({ a: { ...s.a, assets: a.assets } })); };
export { isBuiltIn };
