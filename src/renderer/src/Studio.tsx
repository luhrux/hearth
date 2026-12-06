import { Copy, Download, FolderInput, ImagePlus, Redo2, RotateCcw, Trash2, Undo2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { allThemes, CHOICES, COLORS, COMPOSER_ITEMS, contrastProblems, exportTheme, FONTS, HEADER_ITEMS, importTheme, MONO_FONTS, newId, PANEL_SECTIONS, paletteFrom, RANGES, SIDEBAR_SECTIONS, WORKSPACES, type Arranged, type ChoiceKey, type ColorKey, type Layout, type RangeKey, type Theme } from '@shared/appearance';
import { api, native } from './api';
import { change, chooseTheme, chooseWorkspace, deleteTheme, duplicateTheme, editLayout, editTheme, isBuiltIn, redo, reloadAssets, resetLook, scopeCss, standard, undo, useLook, useTheme } from './look';
import { attempt, toast } from './store';
import { Dialog, Range, Reset, Segments, SortList, Toggle } from './ui';

const TABS = { theme: 'Theme', colors: 'Colors', details: 'Details', layout: 'Layout', extras: 'Extras' } as const;

/** A tiny drawing of the app in the colors of a theme. */
const Swatch = ({ c }: { c: Theme['colors'] }) => (
  <svg viewBox="0 0 96 56" aria-hidden="true" preserveAspectRatio="none"><rect width="96" height="56" fill={c.bg} /><rect width="24" height="56" fill={c.side} /><rect x="5" y="8" width="14" height="3" rx="1.5" fill={c.accent} /><rect x="5" y="16" width="12" height="2.500" rx="1" fill={c.dim} opacity=".7" /><rect x="5" y="22" width="14" height="2.500" rx="1" fill={c.dim} opacity=".7" />
    <rect x="60" y="8" width="29" height="9" rx="3" fill={c.raised2} /><rect x="64" y="11" width="20" height="2.500" rx="1" fill={c.text} /><rect x="32" y="23" width="44" height="2.500" rx="1" fill={c.text} /><rect x="32" y="29" width="36" height="2.500" rx="1" fill={c.dim} /><rect x="32" y="40" width="57" height="10" rx="4" fill={c.raised} stroke={c.line} /><circle cx="83" cy="45" r="3" fill={c.accent} /></svg>
);

function Themes() {
  const a = useLook((s) => s.a); const t = useTheme(); const [name, setName] = useState(t.name); const [ask, setAsk] = useState<{ theme: Theme; layout: Layout | null } | null>(null); const mine = !isBuiltIn(t.id); useEffect(() => setName(t.name), [t.id]);
  const bringIn = (x: { theme: Theme; layout: Layout | null }, css: boolean) => { change((d) => { d.themes.push({ ...x.theme, cssOn: css && !!x.theme.css }); d[x.theme.base] = x.theme.id; if (d.mode !== 'system') d.mode = x.theme.base; if (x.layout) { d.layout = x.layout; d.workspace = 'custom'; } }); chooseTheme(x.theme.id); setAsk(null); toast(`${x.theme.name} was added.`); };
  const load = () => void attempt(async () => { const text = await native.openText('Hearth theme', 'json'); if (!text) return; const x = importTheme(text); if (x.theme.css) setAsk(x); else bringIn(x, false); });
  return <>
    <Segments label="Brightness" value={a.mode} options={{ system: 'Automatic', light: 'Light', dark: 'Dark' }} onChange={(mode) => change((d) => { d.mode = mode; })} />
    <div className="themes" role="radiogroup" aria-label="Theme">{allThemes(a).map((x) => <button key={x.id} role="radio" aria-checked={x.id === t.id} className={x.id === t.id ? 'on' : ''} onClick={() => chooseTheme(x.id)}><Swatch c={x.colors} /><span className="clip">{x.name}</span></button>)}</div>
    {a.mode === 'system' && <p className="small faint">Light and dark each remember their own theme, and Hearth switches together with your system.</p>}
    <section className="col"><h3>This theme</h3>
      {mine ? <input aria-label="Theme name" value={name} onChange={(e) => setName(e.target.value)} onBlur={() => name.trim() && name !== t.name && editTheme((x) => { x.name = name.trim().slice(0, 60); })} /> : <p className="small dim">{t.name} comes with Hearth and stays as it is. When you change something, Hearth continues with your own copy.</p>}
      <div className="row wrap"><button className="btn small" onClick={() => duplicateTheme(t.id)}><Copy size={13} />Duplicate</button>
        <button className="btn small" onClick={() => void attempt(async () => { if (await native.saveText(`${t.name}.hearth-theme.json`, JSON.stringify(exportTheme(t, a.layout), null, 2), 'Hearth theme')) toast('Theme saved. Pictures and fonts are not part of the file.'); })}><Download size={13} />Export</button>
        <button className="btn small" onClick={load}><FolderInput size={13} />Import</button>{mine && <button className="btn small danger" onClick={() => deleteTheme(t.id)}><Trash2 size={13} />Delete</button>}</div></section>
    {ask && <Dialog title={`Import ${ask.theme.name}?`} onClose={() => setAsk(null)} wide><p className="dim">This theme also contains custom CSS. It cannot reach your files or the internet, but it can change how Hearth looks, including hiding buttons. Look through it first if you do not know where the file comes from.</p><pre className="out" style={{ margin: 0 }}>{ask.theme.css}</pre>
      <div className="row" style={{ justifyContent: 'flex-end' }}><button className="btn" onClick={() => setAsk(null)}>Cancel</button><button className="btn" onClick={() => bringIn(ask, true)}>Import with CSS</button><button className="btn primary" onClick={() => bringIn(ask, false)}>Import without CSS</button></div></Dialog>}
  </>;
}

function ColorRow({ k, t }: { k: ColorKey; t: Theme }) {
  const value = t.colors[k]; const [text, setText] = useState(value); const or = standard(t).colors[k]; useEffect(() => setText(value), [value]);
  const put = (v: string) => editTheme((x) => { x.colors[k] = v.toLowerCase(); }, `color-${k}`);
  return <div className="color-row"><input type="color" aria-label={COLORS[k]} value={value} onChange={(e) => put(e.target.value)} /><span className="grow clip">{COLORS[k]}</span><input className="hex mono" aria-label={`${COLORS[k]} as a code`} value={text} maxLength={7} spellCheck={false} onChange={(e) => { setText(e.target.value); if (/^#[0-9a-f]{6}$/i.test(e.target.value)) put(e.target.value); }} onBlur={() => setText(value)} /><Reset name={COLORS[k]} on={value !== or ? () => put(or) : undefined} /></div>;
}
function Colors() {
  const t = useTheme(); const palettes = useLook((s) => s.a.palettes); const [seed, setSeed] = useState(t.colors.accent); const problems = contrastProblems(t.colors);
  return <>
    <section className="col"><h3>From one color</h3><div className="row"><input type="color" aria-label="Starting color" value={seed} onChange={(e) => setSeed(e.target.value)} /><button className="btn small" onClick={() => editTheme((x) => { x.colors = paletteFrom(seed, x.base); })}>Make a matching palette</button></div></section>
    <section><h3>All colors</h3>{(Object.keys(COLORS) as ColorKey[]).map((k) => <ColorRow key={k} k={k} t={t} />)}</section>
    {problems.length > 0 && <div className="notice" role="status"><b>Hard to read</b>{problems.map((p) => <p key={p}>{p}</p>)}</div>}
    <section className="col"><h3>Saved palettes</h3>{palettes.map((p) => <div key={p.id} className="row"><button className="palette grow" title={`Use ${p.name}`} onClick={() => editTheme((x) => { x.colors = { ...p.colors }; })}><span className="dots">{(['bg', 'raised2', 'text', 'accent'] as const).map((k) => <i key={k} style={{ background: p.colors[k] }} />)}</span><span className="clip">{p.name}</span></button><button className="ghost" aria-label={`Delete ${p.name}`} onClick={() => change((a) => { a.palettes = a.palettes.filter((x) => x.id !== p.id); })}><Trash2 size={13} /></button></div>)}
      <div><button className="btn small" onClick={() => change((a) => { a.palettes.push({ id: newId(), name: `${t.name} ${a.palettes.length + 1}`, colors: { ...t.colors } }); })}>Save these colors</button></div></section>
  </>;
}

function Details() {
  const t = useTheme(); const or = standard(t); const fonts = useLook((s) => s.a.assets).filter((x) => x.kind === 'font');
  const group = (title: string, keys: RangeKey[]) => <section><h3>{title}</h3>{keys.map((k) => { const [label, min, max, step, unit] = RANGES[k]; return <Range key={k} label={label} value={t[k]} min={min} max={max} step={step} unit={unit} onChange={(v) => editTheme((x) => { x[k] = v; }, k)} onReset={t[k] !== or[k] ? () => editTheme((x) => { x[k] = or[k]; }) : undefined} />; })}</section>;
  const font = (key: 'font' | 'mono', label: string, options: readonly string[]) => { const all = [...new Set([...options, ...fonts.map((f) => f.name), t[key]])]; return <div className="field"><label htmlFor={`f-${key}`}>{label}</label><div className="row"><select id={`f-${key}`} value={t[key]} onChange={(e) => editTheme((x) => { x[key] = e.target.value; })}>{all.map((f) => <option key={f}>{f}</option>)}</select><Reset name={label} on={t[key] !== or[key] ? () => editTheme((x) => { x[key] = or[key]; }) : undefined} /></div></div>; };
  return <>
    <section className="col"><h3>Text</h3>{font('font', 'Font', FONTS)}{font('mono', 'Font for code', MONO_FONTS)}</section>
    {group('Size and spacing', ['fontSize', 'density', 'threadWidth'])}{group('Surfaces', ['radius', 'border', 'shadow', 'panelOpacity', 'blur'])}{group('Icons and motion', ['iconSize', 'iconStroke', 'motion'])}
    <section className="col"><h3>Parts</h3>{(Object.keys(CHOICES) as ChoiceKey[]).map((k) => <div key={k} className="field"><span className="label">{CHOICES[k][0]}</span><Segments label={CHOICES[k][0]} value={t[k] as string} options={CHOICES[k][1] as Record<string, string>} onChange={(v) => editTheme((x) => { (x as unknown as Record<string, string>)[k] = v; })} /></div>)}</section>
  </>;
}

function LayoutTab() {
  const a = useLook((s) => s.a); const l = a.layout; const [name, setName] = useState('');
  const sort = (key: 'sidebar' | 'panel' | 'composer' | 'header', names: Record<string, string>, label: string) => <SortList label={label} names={names} order={l[key].order} hidden={l[key].hidden} onChange={(order, hidden) => editLayout((x) => { Object.assign(x[key] as Arranged, { order, hidden }); })} />;
  const side = (key: 'sidebar' | 'panel', title: string, names: Record<string, string>, min: number, max: number) => <section className="col"><h3>{title}</h3><Toggle label="Show" value={l[key].visible} onChange={(v) => editLayout((x) => { x[key].visible = v; })} /><Segments label={`${title}: side`} value={l[key].side} options={{ left: 'Left', right: 'Right' }} onChange={(v) => editLayout((x) => { x[key].side = v; })} /><Range label="Width" value={l[key].width} min={min} max={max} step={2} unit="px" onChange={(v) => editLayout((x) => { x[key].width = v; }, `${key}-width`)} />{sort(key, names, `${title}: order`)}</section>;
  return <>
    <section className="col"><h3>Workspace</h3><div className="col" role="radiogroup" aria-label="Workspace preset">{WORKSPACES.map((w) => <button key={w.id} role="radio" aria-checked={a.workspace === w.id} className={`pick slim ${a.workspace === w.id ? 'on' : ''}`} onClick={() => chooseWorkspace(w.id)}><b>{w.name}</b><span className="small dim">{w.about}</span></button>)}{a.workspace === 'custom' && <div className="pick slim on"><b>Custom</b><span className="small dim">Your own arrangement. Save it below to keep it.</span></div>}</div></section>
    <section className="col"><h3>Saved layouts</h3>{a.layouts.map((x) => <div key={x.id} className="row"><button className="palette grow" onClick={() => change((d) => { d.layout = structuredClone(x.layout); d.workspace = 'custom'; })}><span className="clip">{x.name}</span></button><button className="ghost" aria-label={`Delete ${x.name}`} onClick={() => change((d) => { d.layouts = d.layouts.filter((y) => y.id !== x.id); })}><Trash2 size={13} /></button></div>)}
      <form className="row" onSubmit={(e) => { e.preventDefault(); if (!name.trim()) return; change((d) => { d.layouts.push({ id: newId(), name: name.trim().slice(0, 60), layout: structuredClone(d.layout) }); }); setName(''); }}><input aria-label="Name for this layout" placeholder="Name for this layout" value={name} onChange={(e) => setName(e.target.value)} /><button className="btn small" disabled={!name.trim()}>Save</button></form></section>
    <p className="small faint">Drag a part to move it, or select its handle and press the arrow keys. You can also drag the edge of a side panel.</p>
    {side('sidebar', 'Sidebar', SIDEBAR_SECTIONS, 180, 480)}{side('panel', 'Activity', PANEL_SECTIONS, 240, 720)}
    <section className="col"><h3>Below the message field</h3>{sort('composer', COMPOSER_ITEMS, 'Message field: order')}</section><section className="col"><h3>Top bar</h3>{sort('header', HEADER_ITEMS, 'Top bar: order')}</section>
    <section className="col"><h3>Conversation</h3><div className="field"><span className="label">Thoughts of the model</span><Segments label="Thoughts of the model" value={l.thinking} options={{ folded: 'Folded', open: 'Open', hidden: 'Hidden' }} onChange={(v) => editLayout((x) => { x.thinking = v; })} /></div><Toggle label="Speed and tokens below every answer" value={l.stats} onChange={(v) => editLayout((x) => { x.stats = v; })} /></section>
  </>;
}

const EXAMPLE = '.bubble { border-style: dashed; }\n.thread { letter-spacing: .01em; }';
function Extras() {
  const t = useTheme(); const { a, cssNotes, cssPaused } = useLook(); const [css, setCss] = useState(t.css); useEffect(() => setCss(t.css), [t.id, t.css]); const w = t.wallpaper;
  const add = async (kind: 'font' | 'image') => { const f = await attempt(() => native.pickAsset(kind)); if (!f) return; const x = await attempt(() => api.addAsset(f, kind)); if (!x) return; await reloadAssets(); editTheme((y) => { if (kind === 'image') { y.wallpaper.asset = x.id; if (y.panelOpacity === 1) { y.panelOpacity = 0.8; y.blur = 18; } } else y.font = x.name; }); };
  const remove = async (id: string) => { await attempt(() => api.removeAsset(id)); change((d) => { for (const x of d.themes) if (x.wallpaper.asset === id) x.wallpaper.asset = ''; }); await reloadAssets(); };
  const images = a.assets.filter((x) => x.kind === 'image'); const fonts = a.assets.filter((x) => x.kind === 'font'); const dirty = css !== t.css;
  return <>
    <section className="col"><h3>Wallpaper</h3>{images.map((x) => <div key={x.id} className="row"><button className={`palette grow ${w.asset === x.id ? 'on' : ''}`} onClick={() => editTheme((y) => { y.wallpaper.asset = x.id; })}><span className="clip">{x.name}</span></button><button className="ghost" aria-label={`Delete ${x.name}`} onClick={() => void remove(x.id)}><Trash2 size={13} /></button></div>)}
      <div className="row wrap"><button className="btn small" onClick={() => void add('image')}><ImagePlus size={13} />Choose a picture</button>{w.asset && <button className="btn small" onClick={() => editTheme((y) => { y.wallpaper.asset = ''; })}>No wallpaper</button>}</div>
      {w.asset && <><Range label="Darken or lighten" value={w.dim} min={0} max={1} step={0.05} unit="%" onChange={(v) => editTheme((x) => { x.wallpaper.dim = v; }, 'dim')} /><Range label="Blur the picture" value={w.blur} min={0} max={40} step={1} unit="px" onChange={(v) => editTheme((x) => { x.wallpaper.blur = v; }, 'wblur')} /><Segments label="Size of the picture" value={w.fit} options={{ cover: 'Fill', contain: 'Fit', tile: 'Tile' }} onChange={(v) => editTheme((x) => { x.wallpaper.fit = v; })} /></>}</section>
    <section className="col"><h3>Your own fonts</h3>{fonts.map((x) => <div key={x.id} className="row"><button className={`palette grow ${t.font === x.name ? 'on' : ''}`} style={{ fontFamily: `'${x.name}'` }} onClick={() => editTheme((y) => { y.font = x.name; })}><span className="clip">{x.name}</span></button><button className="ghost" aria-label={`Delete ${x.name}`} onClick={() => void remove(x.id)}><Trash2 size={13} /></button></div>)}<div><button className="btn small" onClick={() => void add('font')}>Add a font file</button></div></section>
    <section className="col"><h3>Custom CSS</h3><p className="small dim">For people who know CSS. It cannot load anything from the internet, does not reach this studio, and is switched off while Hearth asks you to approve something.</p>
      <textarea className="mono" rows={9} aria-label="Custom CSS" spellCheck={false} placeholder={EXAMPLE} value={css} onChange={(e) => setCss(e.target.value)} />
      <div className="row"><button className="btn small primary" disabled={!dirty && t.cssOn} onClick={() => { editTheme((x) => { x.css = css; x.cssOn = !!css.trim(); }); }}>{t.css && !t.cssOn && !dirty ? 'Switch on' : 'Apply'}</button>{t.cssOn && <button className="btn small" onClick={() => editTheme((x) => { x.cssOn = false; })}>Switch off</button>}</div>
      {cssPaused && <p className="small" style={{ color: 'var(--warn)' }}>Switched off right now, because Hearth is waiting for your approval.</p>}{(dirty ? scopeCss(css).notes : cssNotes).map((n) => <p key={n} className="small" style={{ color: 'var(--warn)' }}>{n}</p>)}</section>
  </>;
}

export function Studio() {
  const { past, future, studioTab } = useLook(); const View = { theme: Themes, colors: Colors, details: Details, layout: LayoutTab, extras: Extras }[studioTab] ?? Themes; const close = () => useLook.setState({ studio: false });
  return (
    <aside className="studio" aria-label="Appearance">
      <div className="studio-head"><h2 className="grow">Appearance</h2></div>
      <div className="studio-tabs" role="tablist">{Object.entries(TABS).map(([k, t]) => <button key={k} role="tab" aria-selected={k === studioTab} className={k === studioTab ? 'on' : ''} onClick={() => useLook.setState({ studioTab: k })}>{t}</button>)}</div>
      <div className="studio-body" key={studioTab}><View /></div>
      <div className="studio-foot"><button className="ghost" aria-label="Undo" title="Undo" disabled={!past.length} onClick={undo}><Undo2 size={15} /></button><button className="ghost" aria-label="Redo" title="Redo" disabled={!future.length} onClick={redo}><Redo2 size={15} /></button><button className="ghost" title="Standard theme and layout. Your own themes are kept." onClick={resetLook}><RotateCcw size={14} />Reset</button><span className="grow" /><button className="btn small primary" onClick={close}>Done</button></div>
    </aside>
  );
}
