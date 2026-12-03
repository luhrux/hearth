import type { Memory, MemoryCategory } from '@shared/types';
import type { Database } from '../database/db';
import { hasSecret } from '../security/redact';

const STOP = new Set('the a an and or but if then of to in on at for with from by is are was were be been it this that these those i you he she we they my your our me do does did can could should would will please make create build want need use using how what why when where which not no yes so as into about just all any some get have has had new file files project app code'.split(' '));
export const words = (s: string) => [...new Set((s.toLowerCase().match(/[\p{L}\p{N}_]{2,}/gu) ?? []).filter((w) => !STOP.has(w)))];
const similarity = (a: string, b: string) => { const x = new Set(words(a)); const y = new Set(words(b)); if (!x.size || !y.size) return a.trim() === b.trim() ? 1 : 0; let n = 0; x.forEach((w) => { if (y.has(w)) n++; }); return n / Math.max(x.size, y.size); };

export class MemoryStore {
  constructor(private db: Database) {}
  /** Saves a fact. A near-identical one is updated instead of stored twice. */
  save(category: MemoryCategory, content: string, projectId: string | null): { memory: Memory; updated: boolean } {
    const text = content.trim().slice(0, 1000);
    if (!text) throw new Error('The memory is empty.');
    if (hasSecret(text)) throw new Error('This looks like a credential. Credentials are never stored in memory.');
    const scope = category === 'preference' ? null : projectId;
    const same = this.db.memories(scope).find((m) => m.projectId === scope && m.category === category && similarity(m.content, text) >= 0.75);
    return { memory: this.db.saveMemory({ id: same?.id, category, projectId: scope, content: text }), updated: !!same };
  }
  search(query: string, projectId: string | null, limit = 6): Memory[] {
    const w = words(query).slice(0, 24);
    if (!w.length) return [];
    return this.db.searchMemories(w.map((x) => `"${x.replace(/"/g, '')}"`).join(' OR '), projectId, limit);
  }
  /** The few memories worth sending with a request: preferences, then whatever matches the words used. */
  relevant(query: string, projectId: string | null, maxChars = 1600): Memory[] {
    const all = this.db.memories(projectId);
    const pick = [...all.filter((m) => m.category === 'preference').slice(0, 5), ...this.search(query, projectId, 6)];
    if (projectId) pick.push(...all.filter((m) => m.projectId === projectId && (m.category === 'decision' || m.category === 'progress')).slice(0, 3));
    const out = new Map<string, Memory>(); let chars = 0;
    for (const m of pick) { if (out.has(m.id) || chars + m.content.length > maxChars) continue; out.set(m.id, m); chars += m.content.length; }
    return [...out.values()];
  }
}
