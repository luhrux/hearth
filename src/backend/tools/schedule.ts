import { randomUUID } from 'node:crypto';
import { describe, localTime, nextRun, scheduleOf } from '../services/schedule';
import { confirm, fail, ok, type Tool } from './types';

const MAX = 50;

// Reminders and tasks at a time. They run only while Hearth is open, and the user sees and removes them in the settings.
export const scheduleTools: Tool[] = [
  {
    name: 'schedule',
    description: 'Remind the user of something at a time, or do a task by yourself at a time, once or again and again (daily, Monday to Friday, or on chosen days). It works only while Hearth is open. A task is carried out in this conversation as if the user had sent its text, so write it as a full instruction. Use action list to see the schedules and the current local time.',
    parameters: {
      type: 'object', required: ['action'], properties: {
        action: { type: 'string', enum: ['add', 'list', 'remove'] },
        kind: { type: 'string', enum: ['reminder', 'task'], description: 'reminder shows a message; task makes you do the text as an instruction' },
        text: { type: 'string', description: 'The message of the reminder, or the instruction of the task' },
        repeat: { type: 'string', enum: ['once', 'daily', 'weekdays', 'weekly'], description: 'Default once' },
        time: { type: 'string', description: 'Local time as HH:MM in 24 hours' },
        date: { type: 'string', description: 'For once: the day as YYYY-MM-DD. Without it, the next time the clock shows the time.' },
        in_minutes: { type: 'integer', description: 'For once: in how many minutes, instead of time and date' },
        days: { type: 'array', items: { type: 'string', enum: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] }, description: 'For weekly' },
        id: { type: 'string', description: 'For remove: the id from list' },
      },
    },
    title: (a) => (a.action === 'add' ? `Schedule a ${a.kind === 'task' ? 'task' : 'reminder'}: ${String(a.text ?? '').slice(0, 80)}` : a.action === 'remove' ? 'Remove a schedule' : 'List the schedules'),
    run: async (a, ctx) => {
      const db = ctx.services.db; const now = Date.now(); const all = db.schedules();
      if (a.action === 'list') return ok(`It is now ${localTime(now)}.\n${all.length ? all.map((s) => `- ${s.id.slice(0, 8)}: ${describe(s)} (next: ${localTime(s.nextRun)})`).join('\n') : 'There are no schedules.'}`, `${all.length} scheduled`);
      if (a.action === 'remove') {
        const id = String(a.id ?? '').trim(); const s = id.length >= 4 ? all.filter((x) => x.id.startsWith(id)) : []; if (s.length !== 1) return fail('No schedule has this id. Use action list.');
        db.deleteSchedule(s[0].id); ctx.services.emit({ type: 'schedules' }); return ok(`Removed: ${describe(s[0])}`, 'removed');
      }
      if (a.action !== 'add') return fail('action must be add, list or remove.');
      if (all.length >= MAX) return fail(`There are already ${MAX} schedules. Remove some first.`);
      const p = scheduleOf(a, now); if (typeof p === 'string') return fail(p);
      const s = { ...p, id: randomUUID(), conversationId: p.kind === 'task' ? ctx.conversation.id : null, workspace: ctx.conversation.workspace, nextRun: nextRun(p, now)!, lastRun: null, createdAt: now };
      // A task works later without anyone watching, so it is approved like anything else the assistant does for a long time.
      const no = await confirm(ctx, { tool: 'schedule', title: s.kind === 'task' ? 'Let the assistant do a task by itself later' : 'Set a reminder', detail: describe(s), reasons: s.kind === 'task' ? ['The task runs in this conversation, with its permissions. You can remove it any time in Settings > Scheduled.'] : ['You can remove it any time in Settings > Scheduled.'], risk: 'ask', rule: s.kind === 'task' ? null : 'schedule:reminder' });
      if (no) return fail(no);
      db.saveSchedule(s); ctx.services.emit({ type: 'schedules' });
      return ok(`Scheduled: ${describe(s)}. Next: ${localTime(s.nextRun)}. It is now ${localTime(now)}. It only happens while Hearth is open.`, localTime(s.nextRun));
    },
  },
];
