import fs from 'node:fs';
import path from 'node:path';
import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeTheme, Notification, shell, type IpcMainInvokeEvent } from 'electron';
import { activeTheme } from '@shared/appearance';
import { isBusy, type AppEvent } from '@shared/types';
import { Engine } from '../backend/engine';
import { stopCommandChecker } from '../backend/security/commands';
import { openAtLogin } from './autostart';
import { host } from './host';
import { install, updateWay } from './update';

app.setName('Hearth');
// Tests use their own folder, so they never touch the real conversations.
// A folder called "HearthData" next to the program makes it portable: everything is kept in there.
// An AppImage runs from a temporary folder, so there the place of the file itself counts.
const portable = path.join(path.dirname(process.env.APPIMAGE || app.getPath('exe')), 'HearthData');
app.setPath('userData', process.env.HEARTH_DATA_DIR || (app.isPackaged && fs.existsSync(portable) ? portable : path.join(app.getPath('appData'), 'Hearth')));
app.setAppUserModelId('com.luhrux.hearth');
// Chromium only reads aloud on Linux when it is told to use the speech service of the system.
if (process.platform === 'linux') app.commandLine.appendSwitch('enable-speech-dispatcher');

let win: BrowserWindow | null = null;
let engine: Engine | null = null;
let quitting = false;

const send = (e: AppEvent) => { if (win && !win.isDestroyed()) win.webContents.send('event', e); };
const fromApp = (e: IpcMainInvokeEvent) => e.senderFrame === win?.webContents.mainFrame;

function notify(e: AppEvent) {
  if (!win || win.isFocused() || !engine) return;
  if (e.type === 'reminder') { const n = new Notification({ title: 'Reminder from Hearth', body: e.text }); n.on('click', () => { win?.show(); win?.focus(); }); n.show(); return; }
  const show = (title: string, body: string) => { const n = new Notification({ title, body }); n.on('click', () => { win?.show(); win?.focus(); }); n.show(); };
  if (e.type === 'permission') show('Hearth needs your approval', e.request.title);
  else if (e.type === 'question') show('Hearth has a question', e.request.questions[0].question);
  else if (e.type === 'done' && engine.settings.get().notifyDone) show(e.ok ? `Finished: ${e.title}` : `Stopped: ${e.title}`, e.text || (e.ok ? 'The task is done.' : 'The task needs you to continue.'));
}

function createWindow() {
  // The window starts in the colors of the chosen theme, so nothing flashes before the interface is there.
  const look = activeTheme(engine!.appearance.get(), nativeTheme.shouldUseDarkColors);
  Menu.setApplicationMenu(null);
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 820, minHeight: 560, show: false, backgroundColor: look.colors.bg, title: 'Hearth',
    titleBarStyle: 'hidden', titleBarOverlay: { color: '#00000000', symbolColor: look.colors.dim, height: 44 },
    webPreferences: { preload: path.join(import.meta.dirname, '../preload/index.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, webviewTag: false, spellcheck: false },
  });
  win.once('ready-to-show', () => win?.show());
  // The window only ever shows the app itself. Links open in the normal browser.
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:\/\//.test(url)) void shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (url !== win?.webContents.getURL()) e.preventDefault(); });
  // The microphone is the only permission the window can get, and only for dictation, with the built-in speech recognition or a speech service on this computer.
  const mic = (p: string, kinds?: readonly string[]) => p === 'media' && !!engine && (!!engine.settings.get().speechUrl || engine.listener.ready()) && !!kinds?.length && kinds.every((k) => k === 'audio');
  win.webContents.session.setPermissionRequestHandler((w, p, done, d) => done(w === win?.webContents && mic(p, (d as { mediaTypes?: string[] }).mediaTypes)));
  win.webContents.session.setPermissionCheckHandler((w, p, _o, d) => w === win?.webContents && mic(p, d.mediaType ? [d.mediaType] : []));
  win.webContents.on('before-input-event', (_e, i) => { if (i.type === 'keyDown' && i.key === 'F12' && !app.isPackaged) win?.webContents.toggleDevTools(); });
  win.on('close', (e) => {
    const busy = engine?.db.conversations().filter(isBusy) ?? [];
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
  handle('api', async (name: string, args: unknown[]) => {
    if (!Object.hasOwn(api, name)) throw new Error('Unknown request.');
    const out = await api[name](...args);
    // The system keeps the list of programs that start with it, so a changed setting is passed on.
    if (name === 'updateSettings' && typeof (args[0] as { openAtLogin?: unknown })?.openAtLogin === 'boolean' && app.isPackaged) openAtLogin(e.settings.get().openAtLogin);
    return out;
  });
  handle('pick-folder', async (title: string) => (await dialog.showOpenDialog(win!, { title, properties: ['openDirectory', 'createDirectory'] })).filePaths[0] ?? null);
  handle('pick-files', async () => (await dialog.showOpenDialog(win!, { title: 'Attach files', properties: ['openFile', 'multiSelections'] })).filePaths);
  handle('show-path', (p: string) => { if (typeof p === 'string' && path.isAbsolute(p)) shell.showItemInFolder(p); });
  handle('open-folder', async (p: string) => { const err = path.isAbsolute(p) ? await shell.openPath(`${p}${path.sep}`) : 'Not a folder'; if (err) throw new Error(err); });
  handle('open-link', (url: string) => { if (/^https?:\/\//.test(url)) return shell.openExternal(url); });
  const color = (c: unknown) => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c);
  handle('chrome', (symbol: string, bg: string) => { if (color(symbol) && color(bg)) { win?.setBackgroundColor(bg); if (process.platform !== 'darwin') win?.setTitleBarOverlay({ color: '#00000000', symbolColor: symbol, height: 44 }); } });
  // The interface never reads or writes files itself. The user chooses every one of these in a system dialog.
  handle('save-text', async (name: string, text: string, kind: string) => {
    const { filePath } = await dialog.showSaveDialog(win!, { defaultPath: path.join(app.getPath('documents'), String(name).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').slice(0, 120)), filters: [{ name: kind, extensions: [path.extname(name).slice(1) || 'txt'] }] });
    if (filePath) fs.writeFileSync(filePath, String(text)); return filePath || null;
  });
  handle('open-text', async (kind: string, ext: string, large = false) => {
    const f = (await dialog.showOpenDialog(win!, { properties: ['openFile'], filters: [{ name: kind, extensions: [ext] }] })).filePaths[0]; if (!f) return null;
    if (fs.statSync(f).size > (large === true ? 300 : 2) * 1048576) throw new Error('This file is too large.'); return fs.readFileSync(f, 'utf8');
  });
  handle('pick-asset', async (kind: 'font' | 'image') => (await dialog.showOpenDialog(win!, { properties: ['openFile'], filters: [kind === 'font' ? { name: 'Fonts', extensions: ['woff2', 'woff', 'ttf', 'otf'] } : { name: 'Pictures', extensions: ['png', 'jpg', 'jpeg', 'webp'] }] })).filePaths[0] ?? null);
  handle('copy', (text: string) => clipboard.writeText(String(text)));
  handle('install-update', async () => {
    if (e.db.conversations().some(isBusy)) throw new Error('The assistant is still working. Wait until it is finished, or stop it first.');
    const file = await e.updates.ready(); const { way } = e.updates.get(); if (quitting) return; quitting = true;
    await Promise.race([e.shutdown(), new Promise((r) => setTimeout(r, 12000))]).catch(() => undefined); stopCommandChecker();
    try { await install(way, file); } catch (err) { console.error(err); dialog.showErrorBox('The update could not be installed', `${(err as Error).message}\n\nHearth opens again with the old version.`); app.relaunch(); }
    app.exit(0);
  });
  handle('info', () => ({ version: app.getVersion(), electron: process.versions.electron, dataDir: app.getPath('userData') }));
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  void app.whenReady().then(() => {
    try {
      engine = new Engine({ dataDir: app.getPath('userData'), emit: (e) => { send(e); notify(e); }, trash: (p) => shell.trashItem(p), host: host(), webRoot: path.join(import.meta.dirname, '../renderer'), app: { version: app.getVersion(), way: updateWay(), ...(updateWay() === 'installer' ? { programDir: path.dirname(app.getPath('exe')) } : {}) } });
    } catch (e) { dialog.showErrorBox('Hearth cannot open its data', `${(e as Error).message}\n\nFolder: ${app.getPath('userData')}`); app.exit(1); return; }
    registerIpc(engine); createWindow();
    const s = engine.settings.get(); void engine.runtime.start().then(() => (s.preloadModel && s.setupDone ? engine!.api.preload() : undefined)).catch(() => undefined); void engine.mcp.startAll();
    // Tests have their own data folder and never ask GitHub.
    const look = () => { const x = engine?.settings.get(); if (!quitting && x?.setupDone && x.checkUpdates && x.internet) void engine?.updates.check(); };
    if (app.isPackaged && !process.env.HEARTH_DATA_DIR) { setTimeout(look, 8000); setInterval(look, 24 * 3600_000); }
  });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', (e) => {
    if (quitting || !engine) return;
    e.preventDefault(); quitting = true;
    const done = () => { stopCommandChecker(); app.exit(0); };
    void Promise.race([engine.shutdown(), new Promise((r) => setTimeout(r, 12000))]).then(done, done);
  });
}
