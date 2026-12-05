// The skills that came with 0.6.0: clipboard, screen, charts, presentations, reading scans, schedules and the notice at the end.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { AppEvent } from '@shared/types';
import { readSlides } from '../../src/backend/documents/read';
import { Engine } from '../../src/backend/engine';
import { nextRun, scheduleOf } from '../../src/backend/services/schedule';
import type { Host } from '../../src/backend/tools/types';
import { call, fakeOllama, grayPng, scannedPdf, tmp, type Reply } from './helpers';

export const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAADCAIAAAA2iEnWAAAAFElEQVR4nGP8z8DAwMDAxAADCBYAFAkBBYtWW/cAAAAASUVORK5CYII=', 'base64');
const closers: (() => Promise<unknown>)[] = [];
afterEach(async () => { for (const c of closers.splice(0)) await c(); });

export async function engine(replies: Reply[], o: { host?: Host; settings?: object; capabilities?: string[] } = {}) {
  const fake = await fakeOllama(replies, o.capabilities ?? ['completion', 'tools', 'vision']); const dataDir = tmp(); const ws = tmp('hearth-ws-'); const events: AppEvent[] = [];
  const e = new Engine({ dataDir, emit: (x) => events.push(x), trash: async () => undefined, host: o.host }); closers.push(async () => { await e.shutdown(); await fake.close(); });
  e.settings.update({ ollamaUrl: fake.url, model: 'fake:1b', workspaceRoot: ws, ...o.settings }); const c = await e.api.createConversation({ workspace: ws });
  const asked: string[] = []; e.on((x) => { if (x.type === 'permission') { asked.push(x.request.title); setTimeout(() => void e.api.answerPermission(x.request.id, { allow: true, always: false }), 5); } });
  return { e, fake, events, ws, dataDir, id: c.id, asked, say: async (t: string) => { await e.api.sendMessage(c.id, t); await e.idle(c.id); }, results: () => e.db.messages(c.id).filter((m) => m.role === 'tool'), tools: () => fake.requests.at(-1).tools.map((x: any) => x.function.name) as string[] };
}

describe('Clipboard and screen', () => {
  it('copies, reads after asking, and hides secrets', async () => {
    let board = 'my key is sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGH'; let shots = 0;
    const host: Host = { clipboard: { read: async () => board, write: (t) => { board = t; } }, screenshot: async () => { shots++; return PNG; } };
    const t = await engine([call('clipboard', { action: 'read' }), call('clipboard', { action: 'write', text: 'Copied result' }), call('screenshot', {}), { content: 'Done.' }], { host }); await t.say('Go');
    const r = t.results(); expect(r.map((m) => m.meta.ok)).toEqual([true, true, true]); expect(r[0].content).not.toContain('abcdefghijklmnop'); expect(board).toBe('Copied result'); expect(shots).toBe(1);
    expect(r[2].attachments[0].path.startsWith(path.join(t.dataDir, 'screens'))).toBe(true); expect(t.asked).toEqual(['Read what you copied', 'Look at your screen']);
    expect(t.fake.requests[3].messages.some((m: any) => m.images?.length)).toBe(true);
  });
  it('offers them only where they work', async () => {
    const t = await engine([{ content: 'Hi.' }]); await t.say('Hello'); for (const n of ['clipboard', 'screenshot']) expect(t.tools()).not.toContain(n);
    const blind = await engine([{ content: 'Hi.' }], { host: { screenshot: async () => PNG, clipboard: { read: () => '', write: () => undefined } }, capabilities: ['completion', 'tools'] }); await blind.say('Hello'); expect(blind.tools()).toContain('clipboard'); expect(blind.tools()).not.toContain('screenshot');
  });
});

describe('Charts', () => {
  it('draws bar, line and pie charts, as SVG or through the app as PNG', async () => {
    const drawn: string[] = []; const host: Host = { svgToPng: async (svg) => { drawn.push(svg); return PNG; } };
    const t = await engine([call('create_chart', { path: 'sales', type: 'bar', title: 'Sales <2026>', labels: ['Jan', 'Feb', 'Mar'], series: [{ name: 'Shop', values: [12, '15', -3] }, { name: 'Web', values: [4, null, 9] }] }),
      call('create_chart', { path: 'share.svg', type: 'pie', labels: ['A', 'B'], series: [{ values: [3, 1] }] }), call('create_chart', { path: 'trend.png', type: 'line', labels: ['1', '2'], series: [] }), call('create_chart', { path: 'neg.svg', type: 'pie', labels: ['A'], series: [{ values: [-1] }] }), { content: 'Done.' }], { host });
    await t.say('Charts'); const r = t.results(); expect(r.map((m) => m.meta.ok)).toEqual([true, true, false, false]); expect(fs.readFileSync(path.join(t.ws, 'sales.png')).equals(PNG)).toBe(true);
    expect(drawn[0]).toContain('Sales &lt;2026&gt;'); expect(drawn[0]).toContain('>Web<'); expect(drawn[0].match(/<rect [^>]*rx=/g)!.length).toBeGreaterThanOrEqual(5);
    const pie = fs.readFileSync(path.join(t.ws, 'share.svg'), 'utf8'); expect(pie).toContain('75%'); expect(pie.startsWith('<svg')).toBe(true); expect(r[2].content).toContain('series is required'); expect(r[3].content).toContain('negative');
  });
});

describe('Presentations', () => {
  it('creates a .pptx with a chart from the workspace', async () => {
    const t = await engine([call('create_document', { path: 'talk.pptx', content: '# Talk\nBy me\n\n## Numbers\n![chart](chart.png)\n- Up 20%' }), { content: 'Done.' }]);
    fs.writeFileSync(path.join(t.ws, 'chart.png'), PNG); await t.say('Make slides'); const r = t.results();
    expect(r[0].meta.ok).toBe(true); expect(r[0].content).toContain('2 slides'); expect(readSlides(fs.readFileSync(path.join(t.ws, 'talk.pptx')))).toEqual(['Talk\nBy me', 'Numbers\nUp 20%']);
  });
});

describe('Reading text in pictures', () => {
  it('reads pictures and the scanned pages of a PDF, and points to it from read_document', async () => {
    const seen: string[][] = []; const host: Host = { ocr: async (files) => { seen.push(files.map((f) => `${path.basename(f)} ${fs.readFileSync(f).readUInt32BE(16)}`)); return files.map((_, i) => (i === 1 ? { error: 'broken' } : { text: `Text ${i + 1}` })); } };
    const t = await engine([call('read_text_in_image', { path: 'letter.png' }), call('read_document', { path: 'scan.pdf' }), call('read_text_in_image', { path: 'scan.pdf' }), call('read_text_in_image', { path: 'notes.txt' }), { content: 'Done.' }], { host });
    fs.writeFileSync(path.join(t.ws, 'letter.png'), grayPng(300, 200)); fs.writeFileSync(path.join(t.ws, 'scan.pdf'), scannedPdf([grayPng(400, 500), grayPng(410, 500), grayPng(420, 500)])); fs.writeFileSync(path.join(t.ws, 'notes.txt'), 'x');
    await t.say('Read'); const r = t.results(); expect(r.map((m) => m.meta.ok)).toEqual([true, false, true, false]);
    expect(r[0].content).toBe('Text 1'); expect(r[1].content).toContain('read_text_in_image'); expect(seen[1]).toEqual(['1.png 400', '2.png 410', '3.png 420']);
    expect(r[2].content).toContain('--- page 1 ---\nText 1'); expect(r[2].content).toContain('could not be read: broken'); expect(r[2].content).toContain('--- page 3 ---\nText 3');
    expect(fs.readdirSync(path.join(t.dataDir, 'ocr'))).toEqual([]);
    const none = await engine([{ content: 'Hi.' }]); await none.say('Hi'); expect(none.tools()).not.toContain('read_text_in_image');
  });
});

describe('The notice at the end', () => {
  it('tells once that a task is finished, with the start of the answer, but not after stopping', async () => {
    const t = await engine([{ content: '## Done\nThe **website** is ready in site/.' }]); await t.say('Make it'); const done = t.events.filter((x) => x.type === 'done');
    expect(done).toEqual([{ type: 'done', conversationId: t.id, title: expect.any(String), text: 'Done The website is ready in site/.', ok: true }]);
    await t.e.api.updateConversation(t.id, { title: 'Renamed' }); expect(t.events.filter((x) => x.type === 'done')).toHaveLength(1);
    const slow = await engine([{ content: 'late', delay: 3000 }]); await slow.e.api.sendMessage(slow.id, 'go'); await new Promise((r) => setTimeout(r, 300)); await slow.e.api.stop(slow.id); await slow.e.idle(slow.id); expect(slow.events.filter((x) => x.type === 'done')).toEqual([]);
  });
});

describe('Reminders and scheduled tasks', () => {
  it('finds the next time in local time', () => {
    const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).getTime(); // 4 December 2026 is a Friday.
    expect(nextRun({ repeat: 'daily', time: '08:00', days: [], at: 0 }, at(4, 9))).toBe(at(5, 8)); expect(nextRun({ repeat: 'daily', time: '08:00', days: [], at: 0 }, at(4, 7, 59))).toBe(at(4, 8));
    expect(nextRun({ repeat: 'weekdays', time: '08:00', days: [], at: 0 }, at(4, 9))).toBe(at(7, 8)); expect(nextRun({ repeat: 'weekly', time: '18:30', days: [3], at: 0 }, at(4, 9))).toBe(at(9, 18, 30));
    expect(nextRun({ repeat: 'once', time: '', days: [], at: at(4, 10) }, at(4, 11))).toBeNull();
    expect(scheduleOf({ kind: 'reminder', text: 'x', repeat: 'weekly', time: '9:00' }, at(4, 9))).toContain('days'); expect(scheduleOf({ text: 'x', time: '25:00' }, at(4, 9))).toContain('HH:MM');
    expect(scheduleOf({ text: 'x', time: '08:00', date: '2026-12-01' }, at(4, 9))).toContain('already passed');
  });
  it('asks before adding, shows reminders, runs tasks in their conversation and reports missed ones', async () => {
    const t = await engine([call('schedule', { action: 'add', kind: 'reminder', text: 'Call the bakery', in_minutes: 30 }), call('schedule', { action: 'add', kind: 'task', text: 'Write the daily note', repeat: 'daily', time: '08:00' }),
      call('schedule', { action: 'add', kind: 'task', text: 'x', repeat: 'weekly', time: '08:00' }), call('schedule', { action: 'list' }), { content: 'Set.' }, { content: 'The note is written.' }]);
    await t.say('Plan my day'); const r = t.results(); expect(r.map((m) => m.meta.ok)).toEqual([true, true, false, true]);
    expect(t.asked).toEqual(['Set a reminder', 'Let the assistant do a task by itself later']); expect(r[3].content).toContain('It is now'); expect(r[3].content).toContain('Call the bakery');
    const [rem, task] = await t.e.api.listSchedules().then((l) => [l.find((s) => s.kind === 'reminder')!, l.find((s) => s.kind === 'task')!]); expect(task.conversationId).toBe(t.id);
    await t.e.tickSchedules(rem.nextRun - 1000); expect(t.events.filter((x) => x.type === 'reminder')).toEqual([]);
    await t.e.tickSchedules(rem.nextRun + 1000); expect(t.events.filter((x) => x.type === 'reminder')).toEqual([{ type: 'reminder', text: 'Call the bakery', conversationId: null }]);
    expect((await t.e.api.listSchedules()).map((s) => s.kind)).toEqual(['task']);
    await t.e.tickSchedules(task.nextRun + 1000); await t.e.idle(t.id); const user = t.e.db.messages(t.id).filter((m) => m.role === 'user').at(-1)!; expect(user.content).toBe('Scheduled task: Write the daily note');
    const again = (await t.e.api.listSchedules())[0]; expect(again.nextRun - task.nextRun).toBeGreaterThan(23 * 3600000); expect(again.lastRun).not.toBeNull();
    await t.e.tickSchedules(again.nextRun + 13 * 3600000); expect(t.events.filter((x) => x.type === 'reminder').at(-1)).toMatchObject({ text: expect.stringContaining('did not run because Hearth was closed') });
    expect(t.e.db.messages(t.id).filter((m) => m.role === 'user')).toHaveLength(2);
    await t.e.api.deleteSchedule(again.id); expect(await t.e.api.listSchedules()).toEqual([]);
  });
});
