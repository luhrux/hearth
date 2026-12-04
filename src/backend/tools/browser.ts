import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Browser, BrowserContext, Page } from 'playwright-core';
import type { Settings } from '@shared/types';
import { fold, WINDOWS } from '../platform/os';
import { redact, safeEnv } from '../security/redact';
import { realPath } from '../security/paths';
import { clip } from '../services/text';
import { access } from './filesystem';
import { noteHost } from './shell';
import { confirm, fail, ok, type Tool, type ToolContext } from './types';
import { checkUrl, untrusted } from './web';

const SYSTEM_BROWSERS = ['google-chrome-stable', 'google-chrome', 'chromium', 'chromium-browser', 'microsoft-edge-stable', 'brave-browser'].flatMap((n) => [`/usr/bin/${n}`, `/usr/local/bin/${n}`]).concat('/opt/google/chrome/chrome', '/snap/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
/** A separate browser with an empty profile. It never has the user's logins or history. */
export class BrowserService {
  private browser: Browser | null = null;
  private visible = false;
  private sessions = new Map<string, { context: BrowserContext; page: Page; console: string[] }>();
  constructor(private settings: () => Settings) {}

  /** The Playwright build of Chromium when installed, otherwise a browser of the system. Every Windows 11 PC has Microsoft Edge. */
  async launch(): Promise<Browser> {
    const { browserVisible, browsersDir } = this.settings();
    if (this.browser?.isConnected() && this.visible === browserVisible) return this.browser;
    await this.close();
    process.env.PLAYWRIGHT_BROWSERS_PATH = browsersDir;
    const { chromium } = await import('playwright-core');
    const found = [browsersDir, WINDOWS ? path.join(process.env.LOCALAPPDATA ?? '', 'ms-playwright') : path.join(os.homedir(), '.cache', 'ms-playwright')].flatMap((d) => { try { return fs.readdirSync(d).filter((x) => /^chromium-\d+$/.test(x)).sort().reverse().map((x) => path.join(d, x)); } catch { return []; } })
      .flatMap((d) => (WINDOWS ? ['chrome-win64', 'chrome-win'] : ['chrome-linux64', 'chrome-linux']).map((s) => path.join(d, s, WINDOWS ? 'chrome.exe' : 'chrome'))).concat(WINDOWS ? [] : SYSTEM_BROWSERS).filter((f) => fs.existsSync(f));
    if (!found.length && !WINDOWS) throw new Error('No browser was found. Install Chromium or Google Chrome with the package manager of this system.');
    const start = (exe?: string) => chromium.launch({ headless: !browserVisible, chromiumSandbox: true, ...(WINDOWS ? {} : { env: safeEnv() as Record<string, string> }), ...(exe ? { executablePath: exe } : { channel: 'msedge' }) });
    // On Linux an installed browser may be unable to use its sandbox. Then the next one is tried, never one without a sandbox.
    for (const [i, exe] of (WINDOWS ? found.slice(0, 1) : found).entries()) try { this.browser = await start(exe); break; } catch (e) {
      if (WINDOWS || i === found.length - 1) throw /sandbox/i.test((e as Error).message) ? new Error('No installed browser can use its sandbox on this system, so none was started. Install Google Chrome or the Chromium of your distribution.') : e;
    }
    this.browser ??= await start();
    this.visible = browserVisible;
    return this.browser;
  }
  async page(conversationId: string) {
    const b = await this.launch();
    let s = this.sessions.get(conversationId);
    if (!s || s.page.isClosed()) {
      const context = s?.context ?? (await b.newContext({ viewport: { width: 1280, height: 800 }, acceptDownloads: true }));
      const page = await context.newPage(); page.setDefaultTimeout(12000);
      s = { context, page, console: [] }; const me = s;
      const watch = (p: Page) => {
        p.on('console', (m) => { if (['error', 'warning'].includes(m.type())) { me.console.push(`${m.type()}: ${clip(m.text(), 300)}`); me.console.splice(0, me.console.length - 30); } });
        p.on('pageerror', (e) => me.console.push(`page error: ${clip(e.message, 300)}`));
        p.on('dialog', (d) => { me.console.push(`dialog "${clip(d.message(), 200)}" was dismissed`); void d.dismiss().catch(() => undefined); });
      };
      watch(page);
      context.on('page', (p) => { watch(p); p.setDefaultTimeout(12000); me.page = p; });
      this.sessions.set(conversationId, s);
    }
    return s;
  }
  async closeSession(id: string) { const s = this.sessions.get(id); this.sessions.delete(id); await s?.context.close().catch(() => undefined); }
  async close() { this.sessions.clear(); await this.browser?.close().catch(() => undefined); this.browser = null; }
}

// Runs inside the page: numbers everything that can be used and returns a compact description.
const SNAPSHOT = `(() => {
  document.querySelectorAll('[data-hearth-ref]').forEach(e => e.removeAttribute('data-hearth-ref'));
  const seen = e => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const name = e => (e.getAttribute('aria-label') || (e.labels && e.labels[0] && e.labels[0].innerText) || e.placeholder || e.innerText || e.title || e.alt || e.name || e.value || '').trim().replace(/\\s+/g, ' ').slice(0, 90);
  const items = []; let n = 0, more = 0;
  for (const e of document.querySelectorAll('a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=link],[role=tab],[role=checkbox],[role=menuitem],[contenteditable=true],[onclick]')) {
    if (!seen(e)) continue;
    if (n >= 120) { more++; continue; }
    e.setAttribute('data-hearth-ref', String(++n));
    const t = e.tagName.toLowerCase(), k = e.getAttribute('role') || (t === 'a' ? 'link' : t === 'input' ? 'input ' + e.type : t);
    const v = (t === 'input' || t === 'textarea' || t === 'select') && e.type !== 'password' && e.value ? ' value="' + String(e.value).slice(0, 60) + '"' : '';
    items.push('[' + n + '] ' + k + ' "' + name(e) + '"' + v + (e.checked ? ' checked' : '') + (e.disabled ? ' disabled' : ''));
  }
  return { items, more, text: (document.body ? document.body.innerText : '').replace(/\\n{3,}/g, '\\n\\n') };
})()`;

async function describe(page: Page, log: string[], textLimit = 3500): Promise<string> {
  await page.waitForLoadState('domcontentloaded').catch(() => undefined);
  await page.waitForLoadState('networkidle', { timeout: 2500 }).catch(() => undefined);
  const s = (await page.evaluate(SNAPSHOT)) as { items: string[]; more: number; text: string };
  const problems = log.splice(0);
  return `Page: ${await page.title()}\nAddress: ${page.url()}\nText:\n${clip(s.text.trim(), textLimit) || '(no text)'}\n\nElements (use the number as ref):\n${s.items.join('\n') || '(none)'}${s.more ? `\n[${s.more} more]` : ''}${problems.length ? `\n\nBrowser console:\n${problems.slice(-10).join('\n')}` : ''}`;
}
const isLocal = (u: string) => /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])([:/]|$)/.test(u) || u === 'about:blank';

export const browserTools: Tool[] = [
  {
    name: 'browser',
    description: 'Control a real web browser with an empty profile. open returns the page text and numbered elements; use those numbers as ref for click and fill. Also good for testing web apps you built on localhost. screenshot saves an image of the page.',
    parameters: {
      type: 'object', required: ['action'],
      properties: {
        action: { type: 'string', enum: ['open', 'look', 'click', 'fill', 'press', 'back', 'screenshot', 'download', 'close'] },
        url: { type: 'string', description: 'For open' }, ref: { type: 'integer', description: 'Element number, for click, fill and download' },
        text: { type: 'string', description: 'For fill: the text or option. For press: the key, such as Enter' }, path: { type: 'string', description: 'For screenshot and download: file to save' },
      },
    },
    title: (a) => ({ open: `Open ${a.url}`, look: 'Look at the page', click: `Click element ${a.ref}`, fill: `Fill element ${a.ref}`, press: `Press ${a.text}`, back: 'Go back', screenshot: 'Take a screenshot', download: 'Download a file', close: 'Close the browser' } as Record<string, string>)[a.action] ?? 'Browser',
    run: async (a, ctx) => {
      const b = ctx.services.browser; const id = ctx.conversation.id;
      if (a.action === 'close') { await b.closeSession(id); return ok('Browser closed.'); }
      const s = await b.page(id);
      const result = async (note = '') => { try { noteHost(ctx, new URL(s.page.url()).hostname); } catch { /* about:blank */ } const d = `${note}${await describe(s.page, s.console)}`; return ok(isLocal(s.page.url()) ? redact(d) : untrusted(s.page.url(), d), (await s.page.title()) || s.page.url()); };
      const target = async () => {
        const l = s.page.locator(`[data-hearth-ref="${Number(a.ref)}"]`);
        return Number(a.ref) && (await l.count()) === 1 ? l : null;
      };
      // Typing into or submitting to a real website sends data out, so the user approves each site once.
      const outward = async (title: string, detail: string): Promise<string | null> => {
        if (isLocal(s.page.url())) return null;
        if (ctx.conversation.mode === 'readonly') return 'Read-only mode is on, so websites cannot be changed or filled in.';
        const host = new URL(s.page.url()).hostname;
        return confirm(ctx, { tool: 'browser', title: `${title} on ${host}`, detail, reasons: [`This sends information to ${host}.`], risk: 'ask', rule: `site:${host}` });
      };
      try {
        switch (a.action) {
          case 'open': {
            const c = await checkUrl(ctx, a.url, 'browser'); if (c.error !== undefined) return fail(c.error);
            const r = await s.page.goto(c.url.href, { waitUntil: 'domcontentloaded', timeout: 30000 });
            return result(r && r.status() >= 400 ? `The server answered with status ${r.status()}.\n` : '');
          }
          case 'look': return result();
          case 'back': await s.page.goBack(); return result();
          case 'click': {
            const l = await target(); if (!l) return fail(`There is no element ${a.ref} on the page now. Use look to get current numbers.`);
            const submits = await l.evaluate((e) => { const x = e as HTMLInputElement; return (x.tagName === 'BUTTON' || x.tagName === 'INPUT') && x.type === 'submit' && !!x.form; });
            const label = clip((await l.innerText().catch(() => '')) || 'button', 80);
            if (submits || /\b(buy|pay|order|checkout|subscribe|delete|send|post|publish|sign up|register|confirm)\b/i.test(label)) { const no = await outward(`Press "${label}"`, s.page.url()); if (no) return fail(no); }
            await l.click(); await s.page.waitForTimeout(300);
            return result(`Clicked "${label}".\n`);
          }
          case 'fill': {
            const l = await target(); if (!l) return fail(`There is no element ${a.ref} on the page now. Use look to get current numbers.`);
            const kind = await l.evaluate((e) => `${e.tagName} ${(e as HTMLInputElement).type ?? ''}`.toLowerCase()); const text = String(a.text ?? '');
            if (/password/.test(kind) && !isLocal(s.page.url())) return fail('Passwords are never typed into websites. Ask the user to do this part.');
            const no = await outward('Type into a form', clip(text, 400)); if (no) return fail(no);
            if (kind.startsWith('select')) await l.selectOption({ label: text }).catch(() => l.selectOption(text));
            else if (/checkbox|radio/.test(kind)) await l.setChecked(!/^(false|no|off|0|)$/i.test(text));
            else await l.fill(text);
            return ok(`Filled element ${a.ref}.`);
          }
          case 'press': { const no = /^enter$/i.test(String(a.text)) ? await outward('Submit', s.page.url()) : null; if (no) return fail(no); await s.page.keyboard.press(String(a.text || 'Enter')); await s.page.waitForTimeout(300); return result(); }
          case 'screenshot': {
            const r = await access(ctx, a.path || `screenshot-${Date.now()}.png`, 'write', 'browser'); if (r.error !== undefined) return fail(r.error);
            if (fs.existsSync(r.path) && !ctx.state.created.has(fold(r.path))) return fail('That file already exists. Choose another name.');
            fs.mkdirSync(path.dirname(r.path), { recursive: true }); await s.page.screenshot({ path: r.path }); ctx.state.created.add(fold(realPath(r.path)));
            const res = ok(`Saved a screenshot to ${r.path} (${fs.statSync(r.path).size} bytes).${ctx.sees ? ' It follows as a picture.' : ' You cannot see pictures, so use look to check the page.'}`, path.basename(r.path)); return ctx.sees ? { ...res, images: [r.path] } : res;
          }
          case 'download': {
            const l = await target(); if (!l) return fail(`There is no element ${a.ref} on the page now.`);
            const wait = s.page.waitForEvent('download', { timeout: 30000 }); wait.catch(() => undefined); await l.click(); const d = await wait;
            const name = path.basename(d.suggestedFilename()).replace(/[<>:"/\\|?*]/g, '_');
            const r = await access(ctx, a.path || path.join('downloads', name), 'write', 'browser'); if (r.error !== undefined) return fail(r.error);
            if (fs.existsSync(r.path)) return fail('That file already exists. Choose another path.');
            const no = await confirm(ctx, { tool: 'browser', title: 'Download a file', detail: `${d.url()}\nto ${r.path}`, reasons: ['Files from the internet can be harmful. It will not be opened without asking you.'], risk: 'ask', rule: null }); if (no) return fail(no);
            fs.mkdirSync(path.dirname(r.path), { recursive: true }); await d.saveAs(r.path); ctx.state.downloads.add(path.basename(r.path).toLowerCase());
            return ok(`Downloaded ${r.path} (${fs.statSync(r.path).size} bytes).`, name);
          }
          default: return fail('Unknown action.');
        }
      } catch (e) {
        if (ctx.signal.aborted) throw e;
        return fail(`The browser reported: ${clip((e as Error).message.split('\n')[0], 300)}`);
      }
    },
  },
];
export type { ToolContext };
