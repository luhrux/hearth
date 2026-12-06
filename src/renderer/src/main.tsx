import '@fontsource-variable/inter';
import '@fontsource-variable/jetbrains-mono';
import './styles.css';
import { createRoot } from 'react-dom/client';

// In the desktop window the preload script provides the bridge to the engine. In a browser on a phone it is the web bridge.
async function start() {
  if (!window.hearth) { const { webBridge } = await import('./web'); window.hearth = await webBridge(); document.documentElement.classList.add('remote'); }
  const { App } = await import('./App');
  createRoot(document.getElementById('root')!).render(<App />);
}
start().catch((e) => { document.getElementById('root')!.textContent = `Hearth cannot be reached: ${(e as Error).message}`; });
