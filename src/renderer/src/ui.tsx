import { X } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

export function Dialog({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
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
    <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }} onClick={(e) => e.stopPropagation()}>
      <div ref={ref} className={`modal dialog ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} style={{ outline: 0 }}>
        <div className="row"><h2 className="grow" style={{ fontSize: 17 }}>{title}</h2><button className="ghost" aria-label="Close" onClick={onClose}><X size={16} /></button></div>
        {children}
      </div>
    </div>, document.body);
}

export function Toggle({ label, hint, value, onChange }: { label: string; hint?: string; value: boolean; onChange: (v: boolean) => void }) {
  return <label className="line"><div><div style={{ fontWeight: 550, fontSize: 13.5 }}>{label}</div>{hint && <div className="small dim">{hint}</div>}</div><input type="checkbox" className="switch" checked={value} onChange={(e) => onChange(e.target.checked)} /></label>;
}

/** Saves when the field is left, so half-typed values are never stored. */
export function Text({ id, label, hint, value, onSave, area, type = 'text', placeholder }: { id: string; label: string; hint?: string; value: string | number; onSave: (v: string) => void; area?: boolean; type?: string; placeholder?: string }) {
  const props = { id, defaultValue: value, placeholder, key: String(value), onBlur: (e: { target: { value: string } }) => { if (e.target.value !== String(value)) onSave(e.target.value); } };
  return <div className="field"><label htmlFor={id}>{label}</label>{area ? <textarea rows={4} {...props} key={props.key} /> : <input type={type} {...props} key={props.key} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />}{hint && <p className="small faint">{hint}</p>}</div>;
}

export const Meter = ({ value, warn }: { value: number; warn?: boolean }) => <div className={`meter ${warn ? 'warn' : ''}`}><i style={{ width: `${Math.min(100, Math.max(0, value * 100))}%` }} /></div>;
