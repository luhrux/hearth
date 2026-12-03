import path from 'node:path';
import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeTheme, Notification, shell, type IpcMainInvokeEvent } from 'electron';
import type { AppEvent } from '@shared/types';
import { Engine } from '../backend/engine';
import { stopCommandChecker } from '../backend/security/commands';

app.setName('Hearth');
// Tests use their own folder, so they never touch the real conversations.
app.setPath('userData', process.env.HEARTH_DATA_DIR || path.join(app.getPath('appData'), 'Hearth'));
app.setAppUserModelId('com.luhrux.hearth');

let win: BrowserWindow | null = null;
let engine: Engine | null = null;
let quitting = false;

const send = (e: AppEvent) => { if (win && !win.isDestroyed()) win.webContents.send('event', e); };
const fromApp = (e: IpcMainInvokeEvent) => e.senderFrame === win?.webContents.mainFrame;

function notify(e: AppEvent) {
  if (!win || win.isFocused() || !engine) return;
  const show = (title: string, body: string) => { const n = new Notification({ title, body }); n.on('click', () => { win?.show(); win?.focus(); }); n.show(); };
  if (e.type === 'permission') show('Hearth needs your approval', e.request.title);
  else if (e.type === 'question') show('Hearth has a question', e.request.questions[0].question);
  else if (e.type === 'conversation' && e.conversation.status === 'idle') show('Hearth is finished', e.conversation.title);
}

function createWindow() {
  nativeTheme.themeSource = 'dark';
  Menu.setApplicationMenu(null);
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 820, minHeight: 560, show: false, backgroundColor: '#1a1918', title: 'Hearth',
    titleBarStyle: 'hidden', titleBarOverlay: { color: '#00000000', symbolColor: '#a8a29a', height: 44 },
    webPreferences: { preload: path.join(import.meta.dirname, '../preload/index.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, webviewTag: false, spellcheck: false },
  });
  win.once('ready-to-show', () => win?.show());
  // The window only ever shows the app itself. Links open in the normal browser.
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:\/\//.test(url)) void shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (url !== win?.webContents.getURL()) e.preventDefault(); });
  win.webContents.session.setPermissionRequestHandler((_w, _p, done) => done(false));
  win.webContents.on('before-input-event', (_e, i) => { if (i.type === 'keyDown' && i.key === 'F12' && !app.isPackaged) win?.webContents.toggleDevTools(); });
  win.on('close', (e) => {
    const busy = engine?.db.conversations().filter((c) => c.status === 'running' || c.status === 'waiting') ?? [];
    if (quitting || !busy.length || process.env.HEARTH_DATA_DIR) return;
    const choice = dialog.showMessageBoxSync(win!, { type: 'question', buttons: ['Keep working', 'Stop and quit'], defaultId: 0, cancelId: 0, message: 'Hearth is still working', detail: 'You can continue the task the next time you open the app.' });
    if (choice === 0) e.preventDefault();
  });
  win.on('closed', () => { win = null; });
  if (process.env.ELECTRON_RENDERER_URL && !app.isPackaged) void win.loadURL(process.env.ELECTRON_RENDERER_URL);
  else void win.loadFile(path.join(import.meta.dirname, '../renderer/index.html'));
}

function registerIpc(e: Engine) {
  const api = e.api as Record<string, (...args: any[]) => Promise<unknown>>;
  // Errors travel as values, because Electron would otherwise wrap them in technical text.
  const handle = (channel: string, fn: (...args: any[]) => unknown) => ipcMain.handle(channel, async (ev, ...args) => {
    if (!fromApp(ev)) return { error: 'Not allowed.' };
    try { return { value: await fn(...args) }; } catch (err) { return { error: (err as Error).message }; }
  });
  handle('api', (name: string, args: unknown[]) => {
    if (!Object.hasOwn(api, name)) throw new Error('Unknown request.');
    return api[name](...args);
  });
  handle('pick-folder', async (title: string) => (await dialog.showOpenDialog(win!, { title, properties: ['openDirectory', 'createDirectory'] })).filePaths[0] ?? null);
  handle('pick-files', async () => (await dialog.showOpenDialog(win!, { title: 'Attach files', properties: ['openFile', 'multiSelections'] })).filePaths);
  handle('show-path', (p: string) => { if (typeof p === 'string' && path.isAbsolute(p)) shell.showItemInFolder(p); });
  handle('open-folder', async (p: string) => { const err = path.isAbsolute(p) ? await shell.openPath(`${p}${path.sep}`) : 'Not a folder'; if (err) throw new Error(err); });
  handle('open-link', (url: string) => { if (/^https?:\/\//.test(url)) return shell.openExternal(url); });
  handle('copy', (text: string) => clipboard.writeText(String(text)));
  handle('info', () => ({ version: app.getVersion(), electron: process.versions.electron, dataDir: app.getPath('userData') }));
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  void app.whenReady().then(() => {
    try {
      engine = new Engine({ dataDir: app.getPath('userData'), emit: (e) => { send(e); notify(e); }, trash: (p) => shell.trashItem(p) });
    } catch (e) { dialog.showErrorBox('Hearth cannot open its data', `${(e as Error).message}\n\nFolder: ${app.getPath('userData')}`); app.exit(1); return; }
    registerIpc(engine); createWindow();
    void engine.runtime.start(); void engine.mcp.startAll();
  });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', (e) => {
    if (quitting || !engine) return;
    e.preventDefault(); quitting = true;
    const done = () => { stopCommandChecker(); app.exit(0); };
    void Promise.race([engine.shutdown(), new Promise((r) => setTimeout(r, 12000))]).then(done, done);
  });
}
