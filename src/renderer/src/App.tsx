import { useEffect, useState, type PointerEvent, type ReactNode } from 'react';
import { Loader2, WifiOff } from 'lucide-react';
import { web } from './api';
import { Chat } from './Chat';
import { COMMANDS, onKey, sides, STUDIO } from './commands';
import { editLayout, useLayout, useLook } from './look';
import { ModelsPage } from './Models';
import { Palette } from './Palette';
import { Panel } from './Panel';
import { ProjectView } from './Project';
import { SettingsDialog } from './Settings';
import { Sidebar } from './Sidebar';
import { boot, toast, useStore } from './store';
import { Studio } from './Studio';
import { Wizard } from './Wizard';

export function Logo({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <path d="M4 29V15C4 8.4 9.4 3 16 3s12 5.4 12 12v14h-5.500V15.400a6.500 6.500 0 0 0-13 0V29z" fill="var(--text)" />
      <path d="M16 29c-3 0-4.900-2-4.900-4.600 0-3.400 3.600-4.400 3.700-8.400 3.200 1.600 6.100 4.700 6.100 8.200C20.900 27 19 29 16 29z" fill="var(--accent)" />
    </svg>
  );
}

const LIMITS = { sidebar: [180, 480], panel: [240, 720] } as const;
/** A side panel with an edge that can be dragged, or moved with the arrow keys. */
function Side({ which, over, edge, children }: { which: 'sidebar' | 'panel'; over: boolean; edge: boolean; children: ReactNode }) {
  const l = useLayout()[which]; const [lo, hi] = LIMITS[which]; const toMain = l.side === 'left' ? 1 : -1;
  const size = (w: number) => editLayout((x) => { x[which].width = Math.round(Math.min(hi, Math.max(lo, w))); }, `${which}-width`);
  const drag = (e: PointerEvent<HTMLDivElement>) => {
    e.preventDefault(); const t = e.currentTarget; t.setPointerCapture(e.pointerId); const x0 = e.clientX; const w0 = l.width; document.body.classList.add('sizing');
    const move = (m: globalThis.PointerEvent) => size(w0 + (m.clientX - x0) * toMain); const end = () => { t.removeEventListener('pointermove', move); t.removeEventListener('pointerup', end); t.removeEventListener('pointercancel', end); document.body.classList.remove('sizing'); };
    t.addEventListener('pointermove', move); t.addEventListener('pointerup', end); t.addEventListener('pointercancel', end);
  };
  return (
    <div className={`side ${l.side} ${over ? 'over' : ''} ${edge ? 'edge' : ''}`} style={{ width: l.width }}>{children}
      <div className="sizer" role="separator" aria-orientation="vertical" aria-label={`Width of the ${which === 'sidebar' ? 'sidebar' : 'activity panel'}`} aria-valuenow={l.width} aria-valuemin={lo} aria-valuemax={hi} tabIndex={0} onPointerDown={drag}
        onKeyDown={(e) => { const d = e.key === 'ArrowRight' ? 16 : e.key === 'ArrowLeft' ? -16 : 0; if (d) { e.preventDefault(); size(l.width + d * toMain); } }} /></div>
  );
}

function Workspace() {
  const view = useStore((s) => s.view); useStore((s) => s.peek); useStore((s) => s.current?.id); const layout = useLayout(); const studio = useLook((s) => s.studio); const [width, setWidth] = useState(window.innerWidth);
  useEffect(() => { const f = () => setWidth(window.innerWidth); window.addEventListener('resize', f); return () => window.removeEventListener('resize', f); }, []);
  const s = sides(width, studio); const bar = s.sidebar && { key: 'sidebar' as const, over: s.sidebarOver, el: <Sidebar /> }; const act = s.panel && { key: 'panel' as const, over: s.panelOver, el: <Panel /> };
  const at = (side: 'left' | 'right') => [side === 'left' ? bar : act, side === 'left' ? act : bar].filter((x) => x && layout[x.key].side === side) as { key: 'sidebar' | 'panel'; over: boolean; el: ReactNode }[];
  // The window buttons lie above whatever is furthest to the right, so that part keeps its corner free.
  const right = at('right'); const last = right.filter((x) => !x.over).at(-1)?.key; const draw = (x: { key: 'sidebar' | 'panel'; over: boolean; el: ReactNode }) => <Side key={x.key} which={x.key} over={x.over} edge={!studio && (x.over || x.key === last)}>{x.el}</Side>;
  return (
    <div className="app">
      {((s.sidebar && s.sidebarOver) || (s.panel && s.panelOver)) && <button className="scrim" aria-label="Close the side panel" onClick={() => useStore.setState({ peek: { sidebar: false, panel: false } })} />}
      {at('left').map(draw)}
      <div className={`center ${!studio && !last ? 'edge' : ''}`}>{view === 'models' ? <ModelsPage /> : view === 'project' ? <ProjectView /> : <Chat />}</div>
      {right.map(draw)}
      {studio && <div className="studio-wrap edge" style={{ width: STUDIO }}><Studio /></div>}
    </div>
  );
}

/** On a phone: tells when the connection to the PC is lost, and that it comes back by itself. */
function LinkState() {
  const [state, setState] = useState(web!.state); useEffect(() => web!.onState(setState), []);
  if (state === 'open') return null;
  return <div className="link-state" role="status">{state === 'connecting' ? <><Loader2 size={14} className="spin" />Connecting to your PC</> : <><WifiOff size={14} />Your PC cannot be reached. Trying again</>}</div>;
}

export function App() {
  const ready = useStore((s) => s.ready); const setupDone = useStore((s) => s.settings?.setupDone); const tab = useStore((s) => s.settingsTab); const palette = useStore((s) => s.palette); const toasts = useStore((s) => s.toasts);
  useEffect(() => {
    boot().catch((e) => toast((e as Error).message, 'error'));
    const block = (e: DragEvent) => e.preventDefault();
    window.addEventListener('keydown', onKey); window.addEventListener('dragover', block); window.addEventListener('drop', block);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('dragover', block); window.removeEventListener('drop', block); };
  }, []);
  return (
    <>
      <div className="wall" aria-hidden="true" />
      {ready && setupDone && <Workspace />}
      {ready && !setupDone && <Wizard />}
      {tab && <SettingsDialog />}
      {palette && <Palette commands={COMMANDS} />}
      {web && <LinkState />}
      <div className="toasts" role="status">{toasts.map((t) => <div key={t.id} className={`toast ${t.kind}`}>{t.text}</div>)}</div>
    </>
  );
}
