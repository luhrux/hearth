import type { Schedule } from '@shared/types';

// When scheduled tasks and reminders come due. Times are in the local time of the computer, so summer time is handled by the system.

const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const WEEKDAYS = [1, 2, 3, 4, 5];
const two = (n: number) => String(n).padStart(2, '0');
export const localTime = (t: number) => { const d = new Date(t); return `${DAYS[d.getDay()][0].toUpperCase()}${DAYS[d.getDay()].slice(1)} ${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`; };

/** The next time after `after`, or null when a single one has passed. */
export function nextRun(s: Pick<Schedule, 'repeat' | 'time' | 'days' | 'at'>, after: number): number | null {
  if (s.repeat === 'once') return s.at > after ? s.at : null;
  const [h, m] = s.time.split(':').map(Number); const days = s.repeat === 'daily' ? [0, 1, 2, 3, 4, 5, 6] : s.repeat === 'weekdays' ? WEEKDAYS : s.days;
  const d = new Date(after);
  for (let i = 0; i < 8; i++) { const c = new Date(d.getFullYear(), d.getMonth(), d.getDate() + i, h, m, 0, 0); if (c.getTime() > after && days.includes(c.getDay())) return c.getTime(); }
  return null;
}

export function describe(s: Schedule): string {
  const when = s.repeat === 'once' ? localTime(s.at) : s.repeat === 'daily' ? `every day at ${s.time}` : s.repeat === 'weekdays' ? `Monday to Friday at ${s.time}` : `every ${s.days.map((d) => DAYS[d]).join(', ')} at ${s.time}`;
  return `${s.kind === 'task' ? 'Task' : 'Reminder'} ${when}: ${s.text}`;
}

/** Turns the arguments of the model into the parts of a schedule, or says what is wrong. */
export function scheduleOf(a: Record<string, unknown>, now: number): Pick<Schedule, 'kind' | 'text' | 'repeat' | 'time' | 'days' | 'at'> | string {
  const kind = a.kind === 'task' ? 'task' : a.kind === 'reminder' || a.kind === undefined ? 'reminder' : null; if (!kind) return 'kind must be task or reminder.';
  const text = String(a.text ?? '').trim().slice(0, 2000); if (!text) return 'text is required: what to remind of, or what to do.';
  const repeat = String(a.repeat ?? 'once'); if (!['once', 'daily', 'weekdays', 'weekly'].includes(repeat)) return 'repeat must be once, daily, weekdays or weekly.';
  if (repeat === 'once' && a.in_minutes !== undefined && a.in_minutes !== null) {
    const n = Number(a.in_minutes); if (!Number.isFinite(n) || n < 1 || n > 60 * 24 * 366) return 'in_minutes must be between 1 and 527040.';
    const at = Math.round(now / 60000 + n) * 60000; return { kind, text, repeat, time: localTime(at).slice(-5), days: [], at };
  }
  const t = /^(\d{1,2}):(\d{2})$/.exec(String(a.time ?? '').trim()); if (!t || Number(t[1]) > 23 || Number(t[2]) > 59) return 'time is required as HH:MM in 24 hours, such as 08:30, or in_minutes for a single one.';
  const time = `${two(Number(t[1]))}:${t[2]}`;
  const days = repeat === 'weekly' ? [...new Set((Array.isArray(a.days) ? a.days : [a.days]).map((d) => DAYS.indexOf(String(d ?? '').toLowerCase().slice(0, 3))).filter((d) => d >= 0))] : [];
  if (repeat === 'weekly' && !days.length) return 'days is required for weekly, such as ["mon","thu"].';
  if (repeat !== 'once') return { kind, text, repeat: repeat as Schedule['repeat'], time, days, at: 0 };
  let at: number;
  if (a.date) {
    const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(a.date).trim()); if (!d) return 'date must look like 2026-12-24.';
    at = new Date(Number(d[1]), Number(d[2]) - 1, Number(d[3]), Number(t[1]), Number(t[2])).getTime(); if (at <= now) return `${localTime(at)} has already passed. It is now ${localTime(now)}.`;
  } else at = nextRun({ repeat: 'daily', time, days: [], at: 0 }, now)!;
  if (at > now + 366 * 86400000) return 'A schedule can be at most one year ahead.';
  return { kind, text, repeat: 'once', time, days: [], at };
}
