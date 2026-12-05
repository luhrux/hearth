import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ocr } from '../backend/services/ocr';
import { app, BrowserWindow, clipboard, desktopCapturer, nativeImage, safeStorage, screen } from 'electron';
import type { Host } from '../backend/tools/types';

/** Prints a finished page to PDF in a hidden window that has no scripts, no network and no access to the app. */
async function pdf(html: string): Promise<Buffer> {
  const file = path.join(app.getPath('temp'), `hearth-${randomUUID()}.html`); fs.writeFileSync(file, html);
  const w = new BrowserWindow({ show: false, webPreferences: { partition: 'hearth-pdf', sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false, webviewTag: false } });
  w.webContents.session.webRequest.onBeforeRequest((d, done) => done({ cancel: !/^(file|data):/.test(d.url) })); w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  try {
    await w.loadFile(file); const margin = 0.8;
    return await w.webContents.printToPDF({ pageSize: 'A4', printBackground: true, margins: { top: margin, bottom: margin, left: margin, right: margin }, displayHeaderFooter: true, headerTemplate: '<span></span>', footerTemplate: '<div style="width:100%;text-align:center;font:8px Segoe UI,Noto Sans,sans-serif;color:#777"><span class="pageNumber"></span></div>', generateTaggedPDF: true, generateDocumentOutline: true });
  } finally { w.destroy(); fs.rmSync(file, { force: true }); }
}

const LONGEST = 1568;
/** The longest side a model uses. Pictures that are smaller, or that the system cannot decode, stay as they are. */
function shrink(b: Buffer): Buffer {
  const i = nativeImage.createFromBuffer(b); if (i.isEmpty()) return b; const { width, height } = i.getSize(); const k = LONGEST / Math.max(width, height); if (k >= 1) return b;
  return i.resize({ width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)), quality: 'best' }).toJPEG(90);
}

/** The main screen in its real size. */
async function screenshot(): Promise<Buffer> {
  const d = screen.getPrimaryDisplay(); const size = { width: Math.round(d.size.width * d.scaleFactor), height: Math.round(d.size.height * d.scaleFactor) };
  const all = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: size }); const s = all.find((x) => x.display_id === String(d.id)) ?? all[0];
  if (!s || s.thumbnail.isEmpty()) throw new Error('The screen could not be captured.'); return s.thumbnail.toPNG();
}

/** Draws a picture in a hidden window without scripts or network, like the PDF files. */
async function svgToPng(svg: string, width: number, height: number): Promise<Buffer> {
  const w = new BrowserWindow({ show: false, width, height, useContentSize: true, enableLargerThanScreen: true, webPreferences: { offscreen: true, partition: 'hearth-pdf', sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false, webviewTag: false } });
  w.webContents.session.webRequest.onBeforeRequest((d, done) => done({ cancel: !/^data:/.test(d.url) })); w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  try {
    // A window cannot always be larger than the screen. Then the picture is drawn smaller, which an SVG allows, and enlarged again.
    const [cw, ch] = w.getContentSize(); const k = Math.min(1, cw / width, ch / height); const sw = Math.floor(width * k); const sh = Math.floor(height * k);
    await w.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html><html><head><style>html,body{margin:0;overflow:hidden;background:#fff}svg{display:block;width:${sw}px;height:${sh}px}</style></head><body>${svg}</body></html>`)}`); await new Promise((r) => setTimeout(r, 150));
    const img = await w.webContents.capturePage({ x: 0, y: 0, width: sw, height: sh }); return (k < 1 || img.getSize().width !== width ? img.resize({ width, height, quality: 'best' }) : img).toPNG();
  } finally { w.destroy(); }
}

/** Without a password store Electron falls back to a fixed key on Linux. That protects nothing, so it does not count. */
const encrypts = () => safeStorage.isEncryptionAvailable() && (process.platform !== 'linux' || !/^(basic_text|unknown)$/.test(safeStorage.getSelectedStorageBackend()));

/** Only called once the app is ready, because nothing can be encrypted before that. */
export const host = (): Host => ({ pdf, shrink, screenshot, svgToPng, ocr, clipboard: { read: () => clipboard.readText(), write: (t) => clipboard.writeText(t) }, ...(encrypts() ? { seal: (t: string) => safeStorage.encryptString(t).toString('base64'), unseal: (t: string) => safeStorage.decryptString(Buffer.from(t, 'base64')) } : { noSeal: process.platform === 'linux' ? 'Environment variables often hold keys, and this computer has no password store to protect them. Install GNOME Keyring or KWallet and start Hearth again.' : 'Environment variables often hold keys, and this computer cannot encrypt them.' }) });
