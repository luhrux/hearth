import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { AppEvent, PermissionAnswer, PermissionRequest, Question, QuestionRequest } from '@shared/types';

export class Cancelled extends Error { constructor() { super('Stopped by the user.'); this.name = 'Cancelled'; } }

/** Holds everything that is waiting for the user: permission requests and questions. */
export class Broker {
  private permissions = new Map<string, { request: PermissionRequest; done: (a: PermissionAnswer) => void }>();
  private questions = new Map<string, { request: QuestionRequest; done: (a: string[]) => void }>();
  private rules = new Map<string, Set<string>>();
  constructor(private emit: (e: AppEvent) => void) {}

  hasRule(conversationId: string, rule: string | null) {
    if (!rule) return false;
    const rules = this.rules.get(conversationId); if (!rules) return false;
    if (rules.has(rule)) return true;
    // A folder approval covers everything below that folder.
    const m = /^(read|write|cmdread|cmdpath):(.+)$/.exec(rule);
    return !!m && [...rules].some((r) => r.startsWith(`${m[1]}:`) && (m[2] + path.sep).startsWith(r.slice(m[1].length + 1).replace(/[\\/]$/, '') + path.sep));
  }
  addRule(conversationId: string, rule: string) { const s = this.rules.get(conversationId) ?? new Set(); s.add(rule); this.rules.set(conversationId, s); }
  clearRules(conversationId: string) { this.rules.delete(conversationId); }

  askPermission(r: Omit<PermissionRequest, 'id'>, signal: AbortSignal): Promise<PermissionAnswer> {
    const request = { ...r, id: randomUUID() };
    return this.wait(this.permissions, request, signal, () => this.emit({ type: 'permission', request })).then((a) => {
      if (a.allow && a.always && request.rule) this.addRule(request.conversationId, request.rule);
      return a;
    });
  }
  askQuestions(conversationId: string, questions: Question[], signal: AbortSignal): Promise<string[]> {
    const request = { id: randomUUID(), conversationId, questions };
    return this.wait(this.questions, request, signal, () => this.emit({ type: 'question', request }));
  }
  private wait<R extends { id: string }, A>(map: Map<string, { request: R; done: (a: A) => void }>, request: R, signal: AbortSignal, announce: () => void): Promise<A> {
    return new Promise((resolve, reject) => {
      if (signal.aborted) return reject(new Cancelled());
      const close = () => { map.delete(request.id); signal.removeEventListener('abort', stop); this.emit({ type: 'request-closed', id: request.id }); };
      const stop = () => { close(); reject(new Cancelled()); };
      signal.addEventListener('abort', stop);
      map.set(request.id, { request, done: (a) => { close(); resolve(a); } });
      announce();
    });
  }
  answerPermission(id: string, a: PermissionAnswer) { this.permissions.get(id)?.done({ allow: a.allow === true, always: a.always === true, note: a.note }); }
  answerQuestions(id: string, answers: string[]) { this.questions.get(id)?.done(answers.map(String)); }
  pending(conversationId: string) {
    return { permissions: [...this.permissions.values()].map((p) => p.request).filter((r) => r.conversationId === conversationId), questions: [...this.questions.values()].map((p) => p.request).filter((r) => r.conversationId === conversationId) };
  }
}
