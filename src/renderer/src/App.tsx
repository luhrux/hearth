import { useEffect } from 'react';
import { Chat } from './Chat';
import { Panel } from './Panel';
import { SettingsDialog } from './Settings';
import { Sidebar } from './Sidebar';
import { boot, newChat, toast, useStore } from './store';
import { Wizard } from './Wizard';

export function Logo({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <path d="M4 29V15C4 8.4 9.4 3 16 3s12 5.4 12 12v14h-5.5V15.4a6.5 6.5 0 0 0-13 0V29z" fill="#ece8e3" />
      <path d="M16 29c-3 0-4.9-2-4.9-4.6 0-3.4 3.6-4.4 3.7-8.4 3.2 1.600 6.100 4.700 6.100 8.200C20.900 27 19 29 16 29z" fill="#e8834a" />
    </svg>
  );
}

export function App() {
  const ready = useStore((s) => s.ready); const setupDone = useStore((s) => s.settings?.setupDone); const tab = useStore((s) => s.settingsTab);
  const panel = useStore((s) => s.panel); const sidebar = useStore((s) => s.sidebar); const current = useStore((s) => !!s.current); const toasts = useStore((s) => s.toasts);
  useEffect(() => {
    boot().catch((e) => toast((e as Error).message, 'error'));
    const key = (e: KeyboardEvent) => {
      if (!e.ctrlKey || !useStore.getState().settings?.setupDone) return;
      if (e.key === 'n') { e.preventDefault(); void newChat(); } else if (e.key === ',') { e.preventDefault(); useStore.setState({ settingsTab: 'general' }); }
      else if (e.key === 'b') { e.preventDefault(); useStore.setState((s) => ({ sidebar: !s.sidebar })); } else if (e.key === 'j') { e.preventDefault(); useStore.setState((s) => ({ panel: !s.panel })); }
    };
    const block = (e: DragEvent) => e.preventDefault();
    window.addEventListener('keydown', key); window.addEventListener('dragover', block); window.addEventListener('drop', block);
    return () => { window.removeEventListener('keydown', key); window.removeEventListener('dragover', block); window.removeEventListener('drop', block); };
  }, []);
  return (
    <>
      {ready && (
        <div className={`app ${panel && current ? 'with-panel' : ''}`}>
          {sidebar ? <Sidebar /> : <div />}
          <Chat />
          {panel && current ? <Panel /> : <div />}
        </div>
      )}
      {ready && !setupDone && <Wizard />}
      {tab && <SettingsDialog />}
      <div className="toasts" role="status">{toasts.map((t) => <div key={t.id} className={`toast ${t.kind}`}>{t.text}</div>)}</div>
    </>
  );
}
