import { Eye, EyeOff, GripVertical, RotateCcw, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

export function Dialog({ title, onClose, children, wide, bare }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean; bare?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    if (!ref.current?.contains(document.activeElement)) ref.current?.focus();
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    document.addEventListener('keydown', key, true);
    return () => { document.removeEventListener('keydown', key, true); before?.focus?.(); };
  }, []);
  // Events inside a dialog must not reach the element that opened it.
  return createPortal(
    <div className={`overlay ${bare ? 'high' : ''}`} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }} onClick={(e) => e.stopPropagation()}>
      <div ref={ref} className={`modal dialog ${wide ? 'wide' : ''} ${bare ? 'bare' : ''}`} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} style={{ outline: 0 }}>
        {!bare && <div className="row"><h2 className="grow" style={{ fontSize: '1.214rem' }}>{title}</h2><button className="ghost" aria-label="Close" onClick={onClose}><X size={16} /></button></div>}
        {children}
      </div>
    </div>, document.body);
}

export function Toggle({ label, hint, value, onChange }: { label: string; hint?: string; value: boolean; onChange: (v: boolean) => void }) {
  return <label className="line"><div><div style={{ fontWeight: 550, fontSize: '0.964rem' }}>{label}</div>{hint && <div className="small dim">{hint}</div>}</div><input type="checkbox" className="switch" checked={value} onChange={(e) => onChange(e.target.checked)} /></label>;
}

/** Saves when the field is left, so half-typed values are never stored. */
export function Text({ id, label, hint, value, onSave, area, rows = 4, type = 'text', placeholder }: { rows?: number; id: string; label: string; hint?: string; value: string | number; onSave: (v: string) => void; area?: boolean; type?: string; placeholder?: string }) {
  const props = { id, defaultValue: value, placeholder, key: String(value), onBlur: (e: { target: { value: string } }) => { if (e.target.value !== String(value)) onSave(e.target.value); } };
  return <div className="field"><label htmlFor={id}>{label}</label>{area ? <textarea rows={rows} {...props} key={props.key} /> : <input type={type} {...props} key={props.key} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />}{hint && <p className="small faint">{hint}</p>}</div>;
}

export const Meter = ({ value, warn }: { value: number; warn?: boolean }) => <div className={`meter ${warn ? 'warn' : ''}`}><i style={{ width: `${Math.min(100, Math.max(0, value * 100))}%` }} /></div>;

export function Segments<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: Record<T, string>; onChange: (v: T) => void }) {
  return <div className="segments" role="radiogroup" aria-label={label}>{(Object.entries(options) as [T, string][]).map(([k, t]) => <button key={k} role="radio" aria-checked={k === value} className={k === value ? 'on' : ''} onClick={() => onChange(k)}>{t}</button>)}</div>;
}

export function Range({ label, value, min, max, step, unit = '', onChange, onReset }: { label: string; value: number; min: number; max: number; step: number; unit?: string; onChange: (v: number) => void; onReset?: () => void }) {
  const shown = unit === '%' ? `${Math.round(value * 100)}%` : `${+value.toFixed(2)}${unit === 'px' ? ' px' : unit}`;
  return <div className="range"><label><span className="grow">{label}</span><span className="num faint">{shown}</span><input type="range" aria-label={label} min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} /></label><Reset name={label} on={onReset} /></div>;
}
export const Reset = ({ name, on }: { name: string; on?: () => void }) => <button className="ghost reset" aria-label={`Reset ${name}`} title="Back to the standard" disabled={!on} style={on ? undefined : { visibility: 'hidden' }} onClick={on}><RotateCcw size={13} /></button>;

/** A list that can be sorted by dragging, or with the arrow keys on the handle. Parts can also be hidden. */
export function SortList({ label, names, order, hidden, onChange }: { label: string; names: Record<string, string>; order: string[]; hidden: string[]; onChange: (order: string[], hidden: string[]) => void }) {
  const [drag, setDrag] = useState<string | null>(null); const [over, setOver] = useState<string[] | null>(null); const list = over ?? order;
  const move = (a: string, to: number) => { const l = list.filter((x) => x !== a); l.splice(Math.max(0, Math.min(l.length, to)), 0, a); return l; };
  return (
    <ul className="sort" aria-label={label}>{list.map((k, i) => (
      <li key={k} draggable className={drag === k ? 'drag' : ''} onDragStart={(e) => { setDrag(k); setOver(order); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', k); }}
        onDragOver={(e) => { if (drag) { e.preventDefault(); if (drag !== k) setOver(move(drag, i)); } }} onDrop={(e) => e.preventDefault()} onDragEnd={() => { if (over && over.join() !== order.join()) onChange(over, hidden); setDrag(null); setOver(null); }}>
        <button className="ghost grip" aria-label={`Move ${names[k]}, use the arrow keys`} onKeyDown={(e) => { const d = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0; if (d) { e.preventDefault(); onChange(move(k, i + d), hidden); } }}><GripVertical size={14} /></button>
        <span className={`grow clip ${hidden.includes(k) ? 'faint' : ''}`}>{names[k]}</span>
        <button className="ghost" aria-label={`${hidden.includes(k) ? 'Show' : 'Hide'} ${names[k]}`} aria-pressed={!hidden.includes(k)} onClick={() => onChange(order, hidden.includes(k) ? hidden.filter((x) => x !== k) : [...hidden, k])}>{hidden.includes(k) ? <EyeOff size={14} /> : <Eye size={14} />}</button>
      </li>))}</ul>
  );
}

/** The tabs in the top bar. When they do not all fit, the edge fades out and the chosen one is scrolled into view. */
export function HeadTabs<T extends string>({ label, tabs, value, onChange }: { label: string; tabs: Record<T, string>; value: T; onChange: (v: T) => void }) {
  const ref = useRef<HTMLElement>(null); const [more, setMore] = useState(false);
  useEffect(() => { const e = ref.current; if (!e) return; const look = () => setMore(e.scrollLeft + e.clientWidth < e.scrollWidth - 2); const o = new ResizeObserver(look); o.observe(e); e.addEventListener('scroll', look); look(); return () => { o.disconnect(); e.removeEventListener('scroll', look); }; }, []);
  useEffect(() => { ref.current?.querySelector('.on')?.scrollIntoView({ block: 'nearest', inline: 'center' }); }, [value]);
  return <nav ref={ref} className={`head-tabs ${more ? 'more' : ''}`} aria-label={label} onWheel={(e) => { if (ref.current) ref.current.scrollLeft += e.deltaY; }}>{(Object.entries(tabs) as [T, string][]).map(([k, t]) => <button key={k} aria-current={k === value ? 'page' : undefined} className={k === value ? 'on' : ''} onClick={() => onChange(k)}>{t}</button>)}</nav>;
}
