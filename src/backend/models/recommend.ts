import { CATEGORIES, SKILLS, type BenchmarkResult, type CatalogModel, type Category, type Estimate, type HardwareReport, type ModelReport, type Pick, type Placement, type RatedSkill, type Recommendations } from '@shared/platform';
import { estimateSpeed } from './speed';

const GB = 1073741824;
/** The cache is stored with 8 bits per value, which is how Hearth starts the runtime. */
const CACHE_BYTES = 1.0625;
const WORKING = 0.35 * GB;
export const CONTEXTS = [8192, 16384, 32768, 65536, 131072, 262144];

/** The image part of a model is only loaded for pictures, so it is needed on top only then. */
export const needBytes = (m: CatalogModel, context: number) => m.size - m.projector + m.cachePerToken * context * CACHE_BYTES + WORKING;

export function fit(m: CatalogModel, h: HardwareReport, context: number): Fit {
  const need = needBytes(m, context); const { gpu, ram } = h.budget; let placement: Placement; let gpuBytes = 0;
  if (gpu >= need) { placement = 'gpu'; gpuBytes = need; } else if (gpu + ram < need) placement = 'none'; else if (gpu > 1.5 * GB) { placement = 'split'; gpuBytes = gpu; } else placement = ram >= need ? 'cpu' : 'none';
  return { placement, contextLength: context, gpuBytes, ramBytes: placement === 'none' ? 0 : need - gpuBytes, needBytes: need, gpuPercent: placement === 'none' ? 0 : Math.round((100 * gpuBytes) / need) };
}
type Fit = Omit<Estimate, 'speed' | 'speedSource' | 'diskOk'>;

/** How fast a model has to be before more speed stops mattering, and what each halving below that costs in points. */
const SPEED: Record<Category, { want: number; least: number; cost: number }> = {
  general: { want: 22, least: 5, cost: 13 }, reasoning: { want: 28, least: 5, cost: 12 }, coding: { want: 28, least: 6, cost: 13 }, agent: { want: 32, least: 8, cost: 14 },
  fast: { want: 120, least: 25, cost: 22 }, long: { want: 22, least: 5, cost: 13 }, vision: { want: 20, least: 5, cost: 13 }, light: { want: 20, least: 8, cost: 12 },
};
const NEEDS: Partial<Record<Category, string>> = { agent: 'tools', vision: 'vision' };
/** Below this a model makes too many mistakes to be called the best at anything. */
const FLOOR: Record<Category, number> = { general: 25, reasoning: 25, coding: 25, agent: 40, fast: 45, long: 40, vision: 30, light: 25 };
const LONG = 131072;

const sameHardware = (b: BenchmarkResult, h: HardwareReport) => b.hardware === hardwareKey(h);
/** Results stay valid only while the parts that decide the speed are the same. */
export const hardwareKey = (h: HardwareReport) => [h.cpu.name, ...h.gpus.filter((g) => g.use !== 'no').map((g) => g.name), Math.round(h.ram.total / GB), h.budget.gpu ? 'gpu' : 'cpu'].join(' | ');

const PART: Record<RatedSkill, ('instructions' | 'reasoning' | 'coding' | 'tools')[]> = { general: ['instructions', 'reasoning'], reasoning: ['reasoning'], coding: ['coding'], agent: ['tools', 'instructions'] };
/** The tests are easy on purpose, so passing them confirms a rating, and failing them lowers it. They cannot raise it. */
export function quality(m: CatalogModel, known: boolean, b: BenchmarkResult | null): { quality: Record<RatedSkill, number>; source: ModelReport['qualitySource'] } {
  const out = { ...m.rating }; let tested = false;
  for (const s of SKILLS) {
    const values = PART[s].flatMap((p) => (b?.scores[p] === undefined ? [] : [b.scores[p]!])); if (!values.length) continue;
    const passed = values.reduce((a, x) => a + x, 0) / values.length; tested = true; out[s] = Math.max(0, (known ? m.rating[s] : 58) - (100 - passed) * 0.5);
  }
  return { quality: out, source: !tested ? 'rating' : known ? 'rating and tests' : 'tests' };
}

function score(c: Category, m: CatalogModel, q: Record<RatedSkill, number>, speed: number, e: Fit, h: HardwareReport): number | null {
  if (e.placement === 'none' || (NEEDS[c] && !m.capabilities.includes(NEEDS[c]!)) || (c === 'long' && m.contextLength < LONG)) return null;
  const s = SPEED[c]; if (speed < s.least) return null;
  let base = c === 'reasoning' || c === 'coding' || c === 'agent' ? q[c] : c === 'vision' || c === 'general' ? q.general : c === 'long' ? q.general * 0.6 + q.agent * 0.4 : q.general;
  if (base < FLOOR[c]) return null;
  // Once answers are useful, speed decides here.
  if (c === 'fast') base = 25 + base / 2;
  if (c === 'reasoning' && !m.capabilities.includes('thinking')) base -= 6;
  // A light model leaves the computer free for other work, so every gigabyte costs points.
  if (c === 'light') { const limit = Math.min(8 * GB, (h.budget.gpu + h.budget.ram) * 0.45); if (e.needBytes > limit) return null; base -= (e.needBytes / GB) * 4; }
  let points = base - Math.max(0, Math.log2(s.want / speed)) * s.cost;
  // Filling nearly all memory works, but leaves nothing for a browser with many tabs.
  if (e.ramBytes > h.budget.ram * 0.85) points -= 4;
  return Math.round(points * 10) / 10;
}

/** A slightly better model is not worth another large download, so models that are already here get a small lead. */
const LEAD = 3.5;
const worth = (m: ModelReport, c: Category) => m.scores[c]! + (m.installed ? LEAD : 0);

export interface RecommendInput { catalog: CatalogModel[]; hardware: HardwareReport; installed: { name: string; digest?: string }[]; extra?: CatalogModel[]; benchmarks: BenchmarkResult[]; contextLength: number; catalogDate: string }

export function recommend(i: RecommendInput): Recommendations {
  const { hardware: h } = i; const latest = new Map<string, BenchmarkResult>();
  for (const b of i.benchmarks) if (b.complete && sameHardware(b, h) && (latest.get(b.model)?.createdAt ?? 0) < b.createdAt) latest.set(b.model, b);
  const context = (m: CatalogModel, want: number) => Math.min(want, m.contextLength || want);
  const raw = (m: CatalogModel, want: number) => { const e = fit(m, h, context(m, want)); return { e, speed: estimateSpeed(m, h, e) }; };

  // One measurement also says something about the models that were not measured on the same computer.
  const all = [...i.catalog, ...(i.extra ?? []).filter((x) => !i.catalog.some((m) => m.name === x.name))];
  const ratios = all.flatMap((m) => { const b = latest.get(m.name); if (!b?.tokensPerSecond) return []; const r = raw(m, b.contextLength); return r.speed ? [(b.tokensPerSecond * 2) / (r.speed.low + r.speed.high)] : []; }).sort((a, b) => a - b);
  const tune = ratios.length ? Math.min(2.2, Math.max(0.4, ratios[Math.floor(ratios.length / 2)])) : 1;
  const at = (m: CatalogModel, want: number): Estimate => {
    const { e, speed } = raw(m, want); const b = latest.get(m.name); const measured = b?.tokensPerSecond && e.placement !== 'none' && b.contextLength >= e.contextLength * 0.5 && b.contextLength <= e.contextLength * 2;
    const around = ratios.length ? { low: 1.1, high: 0.95 } : { low: 1, high: 1 };
    return { ...e, speed: measured ? { low: b.tokensPerSecond, high: b.tokensPerSecond } : speed && { low: speed.low * tune * around.low, high: speed.high * tune * around.high }, speedSource: measured ? 'measured' : 'estimated', diskOk: h.models.free < 0 || h.models.free > m.size * 1.05 + 2 * GB };
  };

  const models = all.map((m): ModelReport => {
    const inCatalog = i.catalog.includes(m); const benchmark = latest.get(m.name) ?? null; const have = i.installed.find((x) => x.name === m.name || x.name === `${m.name}:latest`);
    // When the wanted context does not fit at all, a smaller one can still be useful.
    let estimate = at(m, i.contextLength); for (const c of [...CONTEXTS].reverse()) if (estimate.placement === 'none' && c < i.contextLength) estimate = at(m, c);
    const best = [...CONTEXTS].reverse().find((c) => c <= m.contextLength && (estimate.placement === 'gpu' ? fit(m, h, c).placement === 'gpu' : estimate.placement !== 'none' && fit(m, h, c).placement !== 'none' && fit(m, h, c).ramBytes < h.budget.ram * 0.85));
    const q = quality(m, inCatalog, benchmark); const mid = (e: Estimate) => (e.speed ? (e.speed.low + e.speed.high) / 2 : 0); const scores: ModelReport['scores'] = {};
    if (inCatalog || q.source === 'tests') for (const c of CATEGORIES) { const e = c === 'long' ? at(m, LONG) : estimate; const s = score(c, m, q.quality, mid(e), e, h); if (s !== null) scores[c] = s; }
    const speed = mid(estimate); const verdict = estimate.placement === 'none' ? 'no' : speed < 6 ? 'slow' : speed >= 18 ? 'great' : 'good';
    return { model: m, installed: !!have, inCatalog, updateAvailable: !!(have?.digest && m.digest && inCatalog && !have.digest.replace('sha256:', '').startsWith(m.digest.replace('sha256:', '').slice(0, 12))), estimate, bestContext: best ?? estimate.contextLength, scores, quality: q.quality, qualitySource: q.source, verdict, summary: summary(m, estimate, h, speed), labels: [], warnings: warnings(m, estimate, h, benchmark, i.contextLength, !!have), benchmark };
  });

  const picks: Pick[] = [];
  for (const c of CATEGORIES) {
    const ranked = models.filter((m) => m.scores[c] !== undefined && (m.installed || m.estimate.diskOk)).sort((a, b) => worth(b, c) - worth(a, c) || a.model.size - b.model.size);
    if (!ranked.length) continue;
    ranked[0].labels.push(c); picks.push({ category: c, model: ranked[0].model.name, runnerUp: ranked[1]?.model.name ?? null, reasons: reasons(c, ranked[0], ranked[1], models, h) });
  }
  // Hearth is made for getting work done, so the overall choice weighs agent work and coding as much as conversation.
  const overall = (m: ModelReport) => (m.scores.general !== undefined && m.scores.agent !== undefined ? m.scores.general * 0.4 + m.scores.agent * 0.35 + (m.scores.coding ?? 0) * 0.25 + (m.installed ? LEAD : 0) : -1);
  const best = models.filter((m) => (m.installed || m.estimate.diskOk) && overall(m) > 0 && m.scores.coding !== undefined).sort((a, b) => overall(b) - overall(a))[0] ?? models.find((m) => m.model.name === picks.find((p) => p.category === 'general')?.model);
  const notes: string[] = []; if (!models.some((m) => m.estimate.placement !== 'none')) notes.push('No model in the catalog fits into the memory of this computer.');
  else if (!picks.some((p) => p.category === 'agent')) notes.push('No model that fits here is reliable enough for autonomous work. Chatting and short tasks still work.');
  return { picks, best: best?.model.name ?? null, models: models.sort((a, b) => Math.max(overall(b), b.scores.general ?? -2) - Math.max(overall(a), a.scores.general ?? -2)), contextLength: i.contextLength, tuned: ratios.length, catalogDate: i.catalogDate, notes };
}

const gb = (n: number) => `${(n / GB).toFixed(n < 10 * GB ? 1 : 0)} GB`;
const card = (h: HardwareReport) => { const g = h.gpus.filter((x) => x.use !== 'no'); return g.length === 1 ? g[0].name.replace(/^NVIDIA GeForce |^AMD Radeon\s*/i, '') : 'graphics cards'; };
/** Reading speed is about 5 words per second, and a word is about 1.3 tokens. */
const pace = (tps: number) => (tps < 3 ? 'much slower than you read' : tps < 7 ? 'about as fast as you read' : tps < 18 ? 'faster than you read' : tps < 45 ? 'several times faster than you read' : 'almost instantly');
function summary(m: CatalogModel, e: Estimate, h: HardwareReport, speed: number): string {
  if (e.placement === 'none') return `Needs ${gb(e.needBytes)} of memory. This computer can give a model about ${gb(h.budget.gpu + h.budget.ram)}.`;
  const where = e.placement === 'gpu' ? `Fits completely on the ${card(h)}` : e.placement === 'cpu' ? 'Runs on the processor' : m.experts ? `Uses the ${card(h)} for the busiest part and ${gb(e.ramBytes)} of normal memory for the rest` : `${e.gpuPercent}% fits on the ${card(h)}, the rest is in slower normal memory`;
  return `${where} and writes ${pace(speed)}.`;
}
function warnings(m: CatalogModel, e: Estimate, h: HardwareReport, b: BenchmarkResult | null, wanted: number, installed: boolean) {
  const w: string[] = []; if (e.placement === 'none') return w;
  if (!installed && !e.diskOk) w.push(`The download needs ${gb(m.size)}, but the models drive has only ${gb(h.models.free)} free.`);
  if (!m.capabilities.includes('tools')) w.push('Cannot use tools, so it can chat but not work on your files.'); else if (m.rating.agent > 0 && m.rating.agent < 55) w.push('Small models often choose the wrong tool or lose track. Use it for chatting and simple tasks.');
  if (e.contextLength < Math.min(wanted, m.contextLength || wanted)) w.push(`Only a context of ${e.contextLength.toLocaleString('en-US')} tokens fits, less than the ${wanted.toLocaleString('en-US')} you chose.`);
  if (e.ramBytes > h.budget.ram * 0.85) w.push('Uses nearly all spare memory. Close large programs while you use it.');
  if (b?.scores.tools !== undefined && b.scores.tools < 70) w.push(`Passed only ${Math.round(b.scores.tools)}% of the tool checks on this computer.`);
  return w;
}
const WORD: Record<Category, string> = { general: 'everyday questions', reasoning: 'hard questions', coding: 'programming', agent: 'working on its own with tools', fast: 'quick answers', long: 'long texts', vision: 'understanding pictures', light: 'leaving your computer free' };
function reasons(c: Category, m: ModelReport, second: ModelReport | undefined, all: ModelReport[], h: HardwareReport): string[] {
  const r: string[] = []; const e = m.estimate; const s = e.speed!; const speed = s.low === s.high ? `${Math.round(s.low)} tokens per second, measured here` : `an estimated ${Math.round(s.low)} to ${Math.round(s.high)} tokens per second`;
  r.push(c === 'light' ? `Needs only ${gb(e.needBytes)} of memory, so other programs stay fast.` : c === 'fast' ? `The fastest choice that still gives useful answers, with ${speed}.` : `The best balance of quality and speed for ${WORD[c]} on this computer.`);
  r.push(m.summary); if (c !== 'fast') r.push(`Speed: ${speed}.`);
  const skill: RatedSkill = c === 'reasoning' || c === 'coding' || c === 'agent' ? c : 'general';
  // People often ask why the biggest name is not recommended, so answer that before they have to.
  const stronger = all.filter((x) => x !== m && x.inCatalog && x.quality[skill] > m.quality[skill] + 2 && (c !== 'vision' || x.model.capabilities.includes('vision'))).sort((a, b) => b.quality[skill] - a.quality[skill])[0];
  if (stronger && c !== 'light' && c !== 'fast') { const x = stronger.estimate; r.push(x.placement === 'none' ? `${stronger.model.label} is stronger but needs ${gb(x.needBytes)} of memory.` : !stronger.installed && !x.diskOk ? `${stronger.model.label} is stronger, but there is not enough space to download it.` : `${stronger.model.label} is stronger, but would only reach about ${Math.max(1, Math.round((x.speed!.low + x.speed!.high) / 2))} tokens per second here.`); }
  else if (second && m.scores[c]! - second.scores[c]! < 2) r.push(`${second.model.label} is nearly as good here.`);
  if (c === 'vision') r.push('Can look at pictures and screenshots you attach.');
  if (c === 'long') r.push(`Accepts up to ${m.model.contextLength.toLocaleString('en-US')} tokens. ${m.bestContext >= LONG ? 'Enough for a whole book.' : `About ${m.bestContext.toLocaleString('en-US')} fit comfortably here.`}`);
  const behind = all.filter((x) => x !== m && x.scores[c] !== undefined && x.scores[c]! > m.scores[c]!).sort((a, b) => b.scores[c]! - a.scores[c]!)[0];
  if (m.installed && behind) r.push(`Already installed. ${behind.model.label} is slightly better for this, but not enough to be worth a ${gb(behind.model.size)} download.`);
  if (m.benchmark) r.push('Checked with a benchmark on this computer.'); else if (h.budget.overridden) r.push('Based on the memory sizes you entered.');
  return r;
}
