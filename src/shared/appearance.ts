// Everything about how Hearth looks, with its checks. The app, the theme files people share and the tests all use these rules.

export const APPEARANCE_VERSION = 1;

export const COLORS = {
  bg: 'Background', side: 'Side panels', raised: 'Raised surfaces', raised2: 'Buttons and bubbles', line: 'Lines', text: 'Text', dim: 'Secondary text', accent: 'Accent', code: 'Code background', ok: 'Success', warn: 'Warning', bad: 'Error',
} as const;
export type ColorKey = keyof typeof COLORS;
export const FONTS = ['Inter', 'System', 'Segoe UI', 'Calibri', 'Verdana', 'Georgia', 'Cambria'] as const;
export const MONO_FONTS = ['JetBrains Mono', 'Cascadia Code', 'Consolas', 'Courier New'] as const;

/** Numbers with their limits: label, smallest, largest, step, unit. */
export const RANGES = {
  fontSize: ['Text size', 11, 20, 0.5, 'px'], density: ['Spacing', 0.75, 1.35, 0.05, '×'], radius: ['Corner radius', 0, 20, 1, 'px'], border: ['Border width', 0, 3, 0.5, 'px'], shadow: ['Shadows', 0, 2, 0.1, '×'], motion: ['Animation length', 0, 2, 0.1, '×'],
  iconSize: ['Icon size', 0.8, 1.4, 0.05, '×'], iconStroke: ['Icon line width', 1, 3, 0.25, ''], panelOpacity: ['Panel opacity', 0.2, 1, 0.05, '%'], blur: ['Blur behind panels', 0, 40, 2, 'px'], threadWidth: ['Conversation width', 560, 1400, 20, 'px'],
} as const satisfies Record<string, readonly [string, number, number, number, string]>;
export type RangeKey = keyof typeof RANGES;
export const CHOICES = {
  messages: ['Your messages', { bubble: 'Filled', outline: 'Outlined', plain: 'Plain' }], buttons: ['Buttons', { filled: 'Filled', outline: 'Outlined', quiet: 'Quiet' }], tools: ['Tool activity', { box: 'Boxes', line: 'Lines', folded: 'Folded' }],
} as const;
export type ChoiceKey = keyof typeof CHOICES;

export interface Wallpaper { asset: string; dim: number; blur: number; fit: 'cover' | 'contain' | 'tile' }
export interface Theme extends Record<RangeKey, number> {
  id: string; name: string; base: 'dark' | 'light'; colors: Record<ColorKey, string>; font: string; mono: string;
  messages: 'bubble' | 'outline' | 'plain'; buttons: 'filled' | 'outline' | 'quiet'; tools: 'box' | 'line' | 'folded'; wallpaper: Wallpaper;
  css: string; /** CSS from a file somebody shared does nothing until it was looked at and allowed. */ cssOn: boolean;
}

export const SIDEBAR_SECTIONS = { favorites: 'Favorites', projects: 'Projects', conversations: 'Conversations' } as const;
export const PANEL_SECTIONS = { task: 'Current task', plan: 'Plan', files: 'Files', processes: 'Background programs', context: 'Context', hardware: 'Computer' } as const;
export const COMPOSER_ITEMS = { attach: 'Attach files', mode: 'Permissions', model: 'Model', thinking: 'Thinking', mic: 'Dictate', context: 'Context meter' } as const;
export const HEADER_ITEMS = { workspace: 'Folder', find: 'Find in conversation', model: 'Model', panel: 'Activity' } as const;
export interface Arranged { order: string[]; hidden: string[] }
export interface Layout {
  sidebar: Arranged & { visible: boolean; side: 'left' | 'right'; width: number }; panel: Arranged & { visible: boolean; side: 'left' | 'right'; width: number };
  composer: Arranged; header: Arranged; thinking: 'folded' | 'open' | 'hidden'; stats: boolean;
}
export interface SavedLayout { id: string; name: string; layout: Layout }
export interface Palette { id: string; name: string; colors: Record<ColorKey, string> }
export interface Asset { id: string; kind: 'font' | 'image'; name: string; file: string }
export interface Appearance {
  version: number; mode: 'system' | 'light' | 'dark'; light: string; dark: string; themes: Theme[]; palettes: Palette[];
  /** Preset the layout came from. "custom" after the user changed something. */
  workspace: string; layout: Layout; layouts: SavedLayout[]; assets: Asset[];
}

const look = { font: 'Inter', mono: 'JetBrains Mono', fontSize: 14, density: 1, radius: 10, border: 1, shadow: 1, motion: 1, iconSize: 1, iconStroke: 2, panelOpacity: 1, blur: 0, threadWidth: 780, messages: 'bubble', buttons: 'filled', tools: 'box', wallpaper: { asset: '', dim: 0.5, blur: 0, fit: 'cover' }, css: '', cssOn: false } satisfies Partial<Theme>;
const palette = (s: string) => Object.fromEntries(Object.keys(COLORS).map((k, i) => [k, s.split(' ')[i]])) as Record<ColorKey, string>;
const theme = (id: string, name: string, base: Theme['base'], colors: string, more: Partial<Theme> = {}): Theme => ({ ...look, id, name, base, colors: palette(colors), ...more });
//                                                     bg      side    raised  raised2 line    text    dim     accent  code    ok      warn    bad
export const THEMES: Theme[] = [
  theme('hearth-dark', 'Hearth', 'dark', '#1a1918 #151413 #232120 #2c2a28 #2e2b29 #ece8e3 #aaa39b #e8834a #121110 #86b97a #e3b558 #e57368'),
  theme('hearth-light', 'Hearth Day', 'light', '#faf9f7 #f1efeb #ffffff #e9e5df #ddd8d0 #26221e #5f574f #b4501a #f3f0eb #3b7a35 #8a5d00 #b93a30', { shadow: 0.5 }),
  theme('slate', 'Slate', 'dark', '#14181d #0f1216 #1b2127 #252c34 #28303a #e4e9ee #98a4b0 #6cb0d8 #0c0f13 #7dbb92 #dcb45f #e27a78'),
  theme('moss', 'Moss', 'dark', '#161a16 #111411 #1e231e #283028 #2a322a #e5eae2 #a0ab9b #a9c66c #0d100d #86b97a #dfb75a #e0786a'),
  theme('plum', 'Plum', 'dark', '#1b161d #151117 #251e28 #302735 #342b39 #ede6ef #ad9fb3 #d58ac0 #110d13 #88ba8c #e0b45f #ea7474'),
  theme('paper', 'Paper', 'light', '#ffffff #f6f6f4 #ffffff #eceae6 #dcdad5 #1c1c1a #5a5a55 #1f5fa8 #f5f5f2 #2f7a3c #8a5d00 #b3362f', { radius: 4, shadow: 0.3, font: 'Georgia', messages: 'plain' }),
  theme('contrast-dark', 'High Contrast Dark', 'dark', '#000000 #000000 #0d0d0d #262626 #8c8c8c #ffffff #e0e0e0 #ffb347 #000000 #7dff8a #ffe066 #ff8f85', { border: 1.5, shadow: 0, buttons: 'outline' }),
  theme('contrast-light', 'High Contrast Light', 'light', '#ffffff #ffffff #ffffff #ececec #595959 #000000 #2b2b2b #0a3fa8 #f5f5f5 #005c1a #6b4400 #a30000', { border: 1.5, shadow: 0, buttons: 'outline' }),
];

const layout = (p: { sidebar?: Partial<Layout['sidebar']>; panel?: Partial<Layout['panel']>; composer?: Partial<Arranged>; header?: Partial<Arranged>; thinking?: Layout['thinking']; stats?: boolean } = {}): Layout => ({
  sidebar: { visible: true, side: 'left', width: 264, order: Object.keys(SIDEBAR_SECTIONS), hidden: [], ...p.sidebar }, panel: { visible: true, side: 'right', width: 316, order: Object.keys(PANEL_SECTIONS), hidden: ['hardware'], ...p.panel },
  composer: { order: Object.keys(COMPOSER_ITEMS), hidden: [], ...p.composer }, header: { order: Object.keys(HEADER_ITEMS), hidden: ['model'], ...p.header }, thinking: p.thinking ?? 'folded', stats: p.stats ?? false,
});
export interface Workspace { id: string; name: string; about: string; layout: Layout; look?: Partial<Theme> }
export const WORKSPACES: Workspace[] = [
  { id: 'standard', name: 'Standard', about: 'Conversations on the left, the current work on the right.', layout: layout() },
  { id: 'minimal', name: 'Minimal Chat', about: 'Only the conversation. Everything else is one key away.', layout: layout({ sidebar: { visible: false }, panel: { visible: false }, composer: { hidden: ['mode', 'thinking', 'context'] }, header: { hidden: ['workspace', 'model'] }, thinking: 'hidden' }) },
  { id: 'developer', name: 'Developer Workspace', about: 'Changed files and running programs first, with speed and tokens for every answer.', layout: layout({ panel: { width: 380, order: ['task', 'files', 'processes', 'plan', 'context', 'hardware'], hidden: ['hardware'] }, sidebar: { order: ['projects', 'favorites', 'conversations'], width: 250 }, stats: true }) },
  { id: 'research', name: 'Research Workspace', about: 'A wide reading column, saved conversations at hand and little else.', layout: layout({ sidebar: { order: ['favorites', 'conversations', 'projects'], width: 290 }, panel: { visible: false } }), look: { threadWidth: 900 } },
  { id: 'monitor', name: 'Agent Monitoring', about: 'A large activity panel with the plan, live output, context and the load of the computer.', layout: layout({ sidebar: { width: 220 }, panel: { width: 440, order: ['task', 'plan', 'hardware', 'processes', 'files', 'context'], hidden: [] }, thinking: 'open', stats: true }) },
  { id: 'compact', name: 'Compact Mode', about: 'Smaller text and spacing for small windows and laptops.', layout: layout({ sidebar: { width: 210 }, panel: { visible: false, width: 280 } }), look: { density: 0.8, fontSize: 13 } },
];
export const DEFAULT_LAYOUT = WORKSPACES[0].layout;

export const defaultAppearance = (): Appearance => ({ version: APPEARANCE_VERSION, mode: 'system', light: 'hearth-light', dark: 'hearth-dark', themes: [], palettes: [], workspace: 'standard', layout: structuredClone(DEFAULT_LAYOUT), layouts: [], assets: [] });
export const allThemes = (a: Appearance) => [...THEMES, ...a.themes];
export const activeTheme = (a: Appearance, systemDark: boolean): Theme => { const dark = a.mode === 'dark' || (a.mode === 'system' && systemDark); const id = dark ? a.dark : a.light; return allThemes(a).find((t) => t.id === id) ?? THEMES.find((t) => t.id === (dark ? 'hearth-dark' : 'hearth-light'))!; };
export const isBuiltIn = (id: string) => THEMES.some((t) => t.id === id);

// --- Checks. A theme file can come from anywhere, so every value is rebuilt instead of copied.

const HEX = /^#[0-9a-f]{6}$/i;
const text = (v: unknown, max: number, or: string) => (typeof v === 'string' && v.trim() ? v.replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, max) : or);
const pick = <T extends string>(v: unknown, options: readonly T[], or: T): T => (options.includes(v as T) ? (v as T) : or);
const within = (v: unknown, lo: number, hi: number, or: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : or);
const obj = (v: unknown): Record<string, any> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, any>) : {});
const list = (v: unknown, max: number): unknown[] => (Array.isArray(v) ? v.slice(0, max) : []);
const idOf = (v: unknown) => (typeof v === 'string' && /^[\w-]{1,64}$/.test(v) ? v : '');
export const newId = () => `u${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;

export const cleanColors = (v: unknown, or: Record<ColorKey, string>) => Object.fromEntries((Object.keys(COLORS) as ColorKey[]).map((k) => [k, HEX.test(obj(v)[k]) ? String(obj(v)[k]).toLowerCase() : or[k]])) as Record<ColorKey, string>;
export function cleanTheme(v: unknown, o: { trusted: boolean; assets?: Asset[] }): Theme {
  const t = obj(v); const base = pick(t.base, ['dark', 'light'] as const, 'dark'); const or = THEMES[base === 'dark' ? 0 : 1]; const w = obj(t.wallpaper); const has = (a: unknown) => !!o.assets?.some((x) => x.id === a);
  const css = typeof t.css === 'string' ? t.css.slice(0, 50000) : '';
  return {
    id: idOf(t.id) && !isBuiltIn(t.id) ? t.id : newId(), name: text(t.name, 60, 'My theme'), base, colors: cleanColors(t.colors, or.colors), font: text(t.font, 60, or.font).replace(/["'\\;{}()]/g, ''), mono: text(t.mono, 60, or.mono).replace(/["'\\;{}()]/g, ''),
    ...(Object.fromEntries((Object.keys(RANGES) as RangeKey[]).map((k) => [k, within(t[k], RANGES[k][1], RANGES[k][2], or[k])])) as Record<RangeKey, number>),
    messages: pick(t.messages, ['bubble', 'outline', 'plain'] as const, or.messages), buttons: pick(t.buttons, ['filled', 'outline', 'quiet'] as const, or.buttons), tools: pick(t.tools, ['box', 'line', 'folded'] as const, or.tools),
    wallpaper: { asset: has(w.asset) ? w.asset : '', dim: within(w.dim, 0, 1, 0.5), blur: within(w.blur, 0, 40, 0), fit: pick(w.fit, ['cover', 'contain', 'tile'] as const, 'cover') },
    css, cssOn: o.trusted && !!css && t.cssOn === true,
  };
}
/** Known parts in the saved order. Parts that a newer version adds appear at their normal place instead of vanishing. */
export function cleanArranged(v: unknown, known: readonly string[], or: Arranged): Arranged {
  const a = obj(v); const order = [...new Set(list(a.order, 50).filter((x): x is string => known.includes(x as string)))]; const added = known.filter((k) => !order.includes(k));
  for (const k of added) order.splice(Math.min(order.length, known.indexOf(k)), 0, k);
  return { order, hidden: Array.isArray(a.hidden) ? [...new Set([...a.hidden.filter((x) => known.includes(x)), ...(Array.isArray(a.order) ? added.filter((k) => or.hidden.includes(k)) : [])])] : [...or.hidden] };
}
export function cleanLayout(v: unknown): Layout {
  const l = obj(v); const d = DEFAULT_LAYOUT; const side = (k: 'sidebar' | 'panel', names: object, lo: number, hi: number) => ({ ...cleanArranged(l[k], Object.keys(names), d[k]), visible: typeof obj(l[k]).visible === 'boolean' ? obj(l[k]).visible : d[k].visible, side: pick(obj(l[k]).side, ['left', 'right'] as const, d[k].side), width: Math.round(within(obj(l[k]).width, lo, hi, d[k].width)) });
  return { sidebar: side('sidebar', SIDEBAR_SECTIONS, 180, 480), panel: side('panel', PANEL_SECTIONS, 240, 720), composer: cleanArranged(l.composer, Object.keys(COMPOSER_ITEMS), d.composer), header: cleanArranged(l.header, Object.keys(HEADER_ITEMS), d.header), thinking: pick(l.thinking, ['folded', 'open', 'hidden'] as const, d.thinking), stats: l.stats === true };
}

/** Each entry turns a file of one version into the next. Version 0 means a file without a number. */
const MIGRATIONS: ((a: Record<string, any>) => Record<string, any>)[] = [(a) => ({ ...a, version: 1 })];
export function cleanAppearance(v: unknown): Appearance {
  let a = obj(v); const d = defaultAppearance();
  for (let n = Math.max(0, Math.floor(Number(a.version) || 0)); n < MIGRATIONS.length; n++) a = MIGRATIONS[n](a);
  const assets = list(a.assets, 100).map(obj).filter((x) => idOf(x.id) && /^[\w-]+\.(woff2|woff|ttf|otf|png|jpg|webp)$/.test(x.file)).map((x): Asset => ({ id: x.id, kind: pick(x.kind, ['font', 'image'] as const, 'image'), name: text(x.name, 80, 'File').replace(/["'\\;{}()]/g, ''), file: x.file }));
  const themes = list(a.themes, 200).map((t) => cleanTheme(t, { trusted: true, assets })); const known = (id: unknown, or: string) => (THEMES.some((t) => t.id === id) || themes.some((t) => t.id === id) ? (id as string) : or);
  return {
    version: APPEARANCE_VERSION, mode: pick(a.mode, ['system', 'light', 'dark'] as const, 'system'), light: known(a.light, d.light), dark: known(a.dark, d.dark), themes,
    palettes: list(a.palettes, 100).map(obj).map((p) => ({ id: idOf(p.id) || newId(), name: text(p.name, 60, 'Palette'), colors: cleanColors(p.colors, THEMES[0].colors) })),
    workspace: pick(a.workspace, [...WORKSPACES.map((w) => w.id), 'custom'], 'custom'), layout: cleanLayout(a.layout), layouts: list(a.layouts, 50).map(obj).map((x) => ({ id: idOf(x.id) || newId(), name: text(x.name, 60, 'Layout'), layout: cleanLayout(x.layout) })), assets,
  };
}

export interface ThemeFile { hearthTheme: number; theme: Omit<Theme, 'id' | 'cssOn'>; layout?: Layout }
/** Pictures and fonts are left out, because they may belong to somebody else. */
export function exportTheme(t: Theme, l?: Layout): ThemeFile { const { id: _id, cssOn: _on, ...theme } = t; return { hearthTheme: APPEARANCE_VERSION, theme: { ...theme, wallpaper: { ...t.wallpaper, asset: '' } }, ...(l ? { layout: l } : {}) }; }
export function importTheme(source: string): { theme: Theme; layout: Layout | null } {
  let v: Record<string, any>; try { v = obj(JSON.parse(source)); } catch { throw new Error('This file is not a Hearth theme.'); }
  if (!v.hearthTheme || !v.theme) throw new Error('This file is not a Hearth theme.');
  if (Number(v.hearthTheme) > APPEARANCE_VERSION) throw new Error('This theme was made with a newer version of Hearth.');
  return { theme: { ...cleanTheme({ ...obj(v.theme), id: '' }, { trusted: false }) }, layout: v.layout ? cleanLayout(v.layout) : null };
}

// --- Colors

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const light = (hex: string) => { const [r, g, b] = rgb(hex).map((c) => { const x = c / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
/** Contrast as defined by WCAG, from 1 to 21. Normal text needs at least 4.5. */
export const contrast = (a: string, b: string) => { const [x, y] = [light(a), light(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
export const mix = (a: string, b: string, share: number) => `#${rgb(a).map((c, i) => Math.round(c * (1 - share) + rgb(b)[i] * share).toString(16).padStart(2, '0')).join('')}`;
export const onColor = (hex: string) => { const dark = mix(hex, '#000000', 0.9); const bright = mix(hex, '#ffffff', 0.97); return contrast(hex, dark) >= contrast(hex, bright) ? dark : bright; };
/** Places where text would be hard to read with these colors. */
export function contrastProblems(c: Record<ColorKey, string>): string[] {
  const p: string[] = []; const check = (a: ColorKey, b: ColorKey, least: number, what: string) => { const r = contrast(c[a], c[b]); if (r < least) p.push(`${what} has a contrast of only ${r.toFixed(1)}. At least ${least} is readable for most people.`); };
  check('text', 'bg', 4.5, 'Text on the background'); check('text', 'raised2', 4.5, 'Text in bubbles and buttons'); check('dim', 'bg', 4.5, 'Secondary text on the background'); check('dim', 'side', 4.5, 'Secondary text in the side panels'); check('accent', 'bg', 3, 'The accent color on the background'); check('bad', 'bg', 3, 'The error color on the background');
  return p;
}
/** A complete palette from one accent color, so a personal theme takes one click. */
export function paletteFrom(accent: string, base: 'dark' | 'light'): Record<ColorKey, string> {
  const d = THEMES[base === 'dark' ? 0 : 1].colors; const gray = base === 'dark' ? { bg: '#181818', side: '#121212', raised: '#212121', raised2: '#2b2b2b', line: '#2f2f2f', text: '#ebebeb', dim: '#a6a6a6', code: '#0f0f0f' } : { bg: '#fbfbfb', side: '#f2f2f2', raised: '#ffffff', raised2: '#e8e8e8', line: '#dadada', text: '#222222', dim: '#575757', code: '#f3f3f3' };
  const out = { ...d, ...Object.fromEntries(Object.entries(gray).map(([k, v]) => [k, mix(v, accent, k === 'text' || k === 'dim' ? 0.06 : 0.045)])) } as Record<ColorKey, string>;
  let a = accent; for (let i = 0; i < 20 && contrast(a, out.bg) < 4.6; i++) a = mix(a, base === 'dark' ? '#ffffff' : '#000000', 0.08); out.accent = a; return out;
}
