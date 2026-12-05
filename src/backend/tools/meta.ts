import { MEMORY_CATEGORIES, type MemoryCategory, type PlanStep, type Question } from '@shared/types';
import { fail, ok, type Tool } from './types';

const STATUS = ['pending', 'in_progress', 'done', 'skipped'];
export const metaTools: Tool[] = [
  {
    name: 'update_plan', description: 'Show your plan to the user and keep it current. Use it for work with three or more steps. Send the full list each time.', readOnly: true,
    parameters: { type: 'object', required: ['steps'], properties: { steps: { type: 'array', items: { type: 'object', required: ['title', 'status'], properties: { title: { type: 'string' }, status: { type: 'string', enum: STATUS } } } } } },
    title: () => 'Update the plan',
    run: async (a, ctx) => {
      let raw = a.steps; if (typeof raw === 'string') { try { raw = JSON.parse(raw); } catch { return fail('steps must be a list.'); } }
      if (!Array.isArray(raw) || !raw.length) return fail('steps must be a list with at least one step.');
      const steps: PlanStep[] = raw.slice(0, 20).map((s: any) => ({ title: String(typeof s === 'string' ? s : s?.title ?? s?.step ?? s?.description ?? '').slice(0, 160), status: STATUS.includes(s?.status) ? s.status : s?.status === 'completed' ? 'done' : 'pending' })).filter((s) => s.title);
      if (!steps.length) return fail('Every step needs a title.');
      const c = ctx.services.db.updateConversation(ctx.conversation.id, { plan: steps });
      ctx.conversation.plan = steps; ctx.services.emit({ type: 'conversation', conversation: c });
      const done = steps.filter((s) => s.status === 'done' || s.status === 'skipped').length;
      return ok(`Plan saved, ${done} of ${steps.length} finished.${done < steps.length ? ` Next: ${(steps.find((s) => s.status === 'in_progress') ?? steps.find((s) => s.status === 'pending'))!.title}` : ''}`, `${done}/${steps.length}`);
    },
  },
  {
    name: 'ask_user', hidden: (_s, c) => c?.mode === 'full', description: 'Ask the user up to 4 short questions when the answer changes what you build and you cannot sensibly decide yourself. Give options, best first.', readOnly: true,
    parameters: { type: 'object', required: ['questions'], properties: { questions: { type: 'array', items: { type: 'object', required: ['question'], properties: { question: { type: 'string' }, options: { type: 'array', items: { type: 'string' } } } } } } },
    title: () => 'Ask you a question',
    run: async (a, ctx) => {
      let raw = a.questions ?? a.question; if (typeof raw === 'string') { try { raw = JSON.parse(raw); } catch { raw = [{ question: raw, options: a.options }]; } }
      const qs: Question[] = (Array.isArray(raw) ? raw : [raw]).slice(0, 4).map((q: any) => ({ question: String(typeof q === 'string' ? q : q?.question ?? '').trim(), options: Array.isArray(q?.options) ? q.options.slice(0, 6).map((o: any) => String(typeof o === 'object' ? o?.label ?? o?.text ?? JSON.stringify(o) : o)) : [] })).filter((q) => q.question);
      if (!qs.length) return fail('Give at least one question.');
      const answers = await ctx.services.broker.askQuestions(ctx.conversation.id, qs, ctx.signal);
      return ok(qs.map((q, i) => `Q: ${q.question}\nA: ${answers[i]?.trim() || 'No preference, you decide.'}`).join('\n'), 'answered');
    },
  },
  {
    name: 'remember', description: 'Store one lasting fact for future conversations: a user preference, a project fact, an architecture decision or a technical discovery. Never store secrets or things the code already shows.', readOnly: true, hidden: (s) => !s.memoryEnabled,
    parameters: { type: 'object', required: ['category', 'content'], properties: { category: { type: 'string', enum: [...MEMORY_CATEGORIES] }, content: { type: 'string', description: 'One clear sentence' } } },
    title: (a) => `Remember: ${String(a.content ?? '').slice(0, 80)}`,
    run: async (a, ctx) => {
      const category = (MEMORY_CATEGORIES as readonly string[]).includes(a.category) ? (a.category as MemoryCategory) : 'discovery';
      try { const r = ctx.services.memory.save(category, String(a.content ?? ''), ctx.conversation.projectId); return ok(r.updated ? 'Updated an existing memory.' : 'Saved.', category); } catch (e) { return fail((e as Error).message); }
    },
  },
  {
    name: 'recall', description: 'Search your stored memories from earlier conversations.', readOnly: true, hidden: (s) => !s.memoryEnabled,
    parameters: { type: 'object', required: ['query'], properties: { query: { type: 'string' } } },
    title: (a) => `Recall "${a.query}"`,
    run: async (a, ctx) => { const m = ctx.services.memory.search(String(a.query ?? ''), ctx.conversation.projectId, 10); return ok(m.map((x) => `[${x.category}] ${x.content}`).join('\n') || 'Nothing stored about this.', `${m.length} found`); },
  },
];
