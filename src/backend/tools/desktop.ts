import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { picture } from '../documents/markdown';
import { redact } from '../security/redact';
import { clip } from '../services/text';
import { confirm, fail, ok, type Tool } from './types';

// The clipboard and the screen of the user. Both can show private things, so looking asks first, except with full autonomy.
export const desktopTools: Tool[] = [
  {
    name: 'clipboard', description: 'Read the text the user copied, or put text on the clipboard so the user can paste it.',
    hidden: (_s, _c, x) => !x?.host.clipboard,
    parameters: { type: 'object', required: ['action'], properties: { action: { type: 'string', enum: ['read', 'write'] }, text: { type: 'string', description: 'For write: the text to copy' } } },
    title: (a) => (a.action === 'write' ? `Copy text to the clipboard: ${clip(String(a.text ?? ''), 60)}` : 'Read the clipboard'),
    run: async (a, ctx) => {
      const c = ctx.services.host.clipboard; if (!c) return fail('The clipboard can only be used inside the app.');
      if (a.action === 'write') { const t = String(a.text ?? ''); if (!t) return fail('text is required.'); if (t.length > 1_000_000) return fail('This text is too long for the clipboard.'); await c.write(t); return ok(`Copied ${t.length} characters. The user can paste them now.`, 'copied'); }
      if (a.action !== 'read') return fail('action must be read or write.');
      const no = await confirm(ctx, { tool: 'clipboard', title: 'Read what you copied', detail: 'The clipboard can hold passwords or other private text.', reasons: ['Known credential formats are hidden from the model.'], risk: 'ask', rule: 'clipboard:read' }); if (no) return fail(no);
      const t = String(await c.read()); if (!t.trim()) return ok('The clipboard holds no text.', 'empty');
      return ok(redact(t.length > 20000 ? `${t.slice(0, 20000)}\n[${t.length - 20000} more characters]` : t), `${t.length} characters`);
    },
  },
  {
    name: 'screenshot', description: 'Take a picture of the whole screen of the user and look at it, for example to see an error message or a program the user is stuck in.', readOnly: true, needs: 'vision',
    hidden: (_s, _c, x) => !x?.host.screenshot,
    parameters: { type: 'object', properties: {} },
    title: () => 'Look at your screen',
    run: async (_a, ctx) => {
      const shoot = ctx.services.host.screenshot; if (!shoot) return fail('Screenshots can only be taken inside the app.');
      const no = await confirm(ctx, { tool: 'screenshot', title: 'Look at your screen', detail: 'The assistant sees everything that is on the screen right now.', reasons: ['Close or hide what is private first.'], risk: 'ask', rule: 'screen' }); if (no) return fail(no);
      const bytes = await shoot(); const p = picture(bytes); if (!p) return fail('The screen could not be captured.');
      // Kept with Hearth's own files, so the workspace stays clean. Only the model sees it.
      const dir = path.join(ctx.services.dataDir, 'screens'); fs.mkdirSync(dir, { recursive: true }); const file = path.join(dir, `${randomUUID()}.png`); fs.writeFileSync(file, bytes);
      return { ...ok(`The screen (${p.width} x ${p.height}) follows.`, `${p.width} x ${p.height}`), images: [file] };
    },
  },
];
