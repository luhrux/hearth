import { describe, expect, test } from 'vitest';
import type { HardwareReport } from '@shared/platform';
import catalog from '../../src/backend/models/catalog.json';
import { hardwareKey, recommend } from '../../src/backend/models/recommend';
import { detect, report, runtimeGpus } from '../../src/backend/platform';
import { GB } from '../../src/backend/platform/common';
import { LOG_3060, PROFILES, type Profile } from './profiles';

const build = async (p: Profile, o: Partial<HardwareReport['budget']> & { cpuOnly?: boolean; gpuMemoryGb?: number; ramGb?: number; integrated?: boolean } = {}) => report({
  detected: await detect(p.io), overrides: { cpuOnly: !!o.cpuOnly, gpuMemoryGb: o.gpuMemoryGb ?? 0, ramGb: o.ramGb ?? 0 }, integrated: !!o.integrated, seen: p.log ? runtimeGpus(p.log) : null, modelsDir: p.modelsDir, space: p.io.space,
});
const advise = (h: HardwareReport, benchmarks: any[] = [], contextLength = 32768) => recommend({ catalog: catalog.models as any, hardware: h, installed: [], benchmarks, contextLength, catalogDate: '' });

describe('detection on simulated computers', () => {
  test('a Windows desktop with one NVIDIA card', async () => {
    const h = await build(PROFILES.rtx3060);
    expect(h.cpu).toMatchObject({ vendor: 'AMD', cores: 12, threads: 24, name: 'AMD Ryzen 9 5900X 12-Core Processor' }); expect(h.cpu.features).toContain('AVX2');
    expect(h.gpus).toHaveLength(1); expect(h.gpus[0]).toMatchObject({ vendor: 'NVIDIA', kind: 'discrete', use: 'confirmed', backends: ['CUDA', 'Vulkan'], vramTotal: 12 * GB }); expect(h.gpus[0].note).toContain('CUDA');
    expect(h.drives.map((d) => `${d.name} ${d.kind}`)).toEqual(['C: NVMe SSD', 'D: Hard disk']); expect(h.models).toMatchObject({ drive: 'D:', kind: 'Hard disk' }); expect(h.notes.join()).toContain('hard disk');
    expect(h.ram).toMatchObject({ speed: 3200, modules: 2, type: 'DDR4' }); expect(h.budget.gpu).toBeGreaterThan(10.5 * GB); expect(h.budget.ram).toBeLessThan(24 * GB); expect(h.os.support).toBe('tested');
  });
  test('integrated and discrete Radeon cards are told apart, and sizes above 4 GB are right', async () => {
    const h = await build(PROFILES.radeon);
    expect(h.gpus.map((g) => [g.name, g.kind, g.use])).toEqual([['AMD Radeon RX 7900 XTX', 'discrete', 'expected'], ['AMD Radeon(TM) Graphics', 'integrated', 'no']]);
    expect(h.gpus[0]).toMatchObject({ vramTotal: 24 * GB, backends: ['ROCm', 'Vulkan'] }); expect(h.budget.gpu).toBeGreaterThan(21 * GB);
  });
  test('Intel Arc counts and the graphics of an Intel laptop do not, unless switched on', async () => {
    expect((await build(PROFILES.arc)).gpus[0]).toMatchObject({ vendor: 'Intel', kind: 'discrete', use: 'expected', vramTotal: 12 * GB });
    const laptop = await build(PROFILES.laptop); expect(laptop.gpus[0]).toMatchObject({ vendor: 'Intel', kind: 'integrated', use: 'no' }); expect(laptop.budget.gpu).toBe(0); expect(laptop.notes.join(' ')).toContain('processor');
    expect((await build(PROFILES.laptop, { integrated: true })).gpus[0].use).toBe('expected');
  });
  test('several NVIDIA cards are added up', async () => { const h = await build(PROFILES.dual); expect(h.gpus).toHaveLength(2); expect(h.budget.gpu).toBeGreaterThan(44 * GB); expect(h.notes.join()).toContain('several'); });
  test('a card that the runtime refused is not counted', async () => { const h = await build({ ...PROFILES.radeon, log: LOG_3060.replace('library=CUDA', 'library=cpu').replace('RTX 3060', 'CPU') }); expect(h.gpus[0].use).toBe('no'); expect(h.budget.gpu).toBe(0); });
  test('Linux with a Radeon card and another drive for models', async () => {
    const h = await build(PROFILES.linux);
    expect(h.os).toMatchObject({ name: 'Ubuntu 26.04 LTS', support: 'untested' }); expect(h.cpu).toMatchObject({ vendor: 'AMD', cores: 2, threads: 4, features: ['SSE4.2', 'AVX', 'AVX2'] });
    expect(h.gpus[0]).toMatchObject({ vendor: 'AMD', kind: 'discrete', vramTotal: 16 * GB, vramUsed: 1 * GB, utilization: 3, backends: ['ROCm', 'Vulkan'] }); expect(h.gpus[0].name).toContain('RX 7800 XT');
    expect(h.ram.free).toBe(20 * GB); expect(h.models).toMatchObject({ drive: '/data', kind: 'Hard disk' });
  });
  test('shared memory of a Mac is not counted twice', async () => { const h = await build(PROFILES.mac); expect(h.gpus[0]).toMatchObject({ vendor: 'Apple', backends: ['Metal'] }); expect(h.budget.gpu + h.budget.ram).toBeLessThan(32 * GB); expect(h.budget.unified).toBe(true); });
  test('nothing breaks when every tool is missing', async () => { const h = await build(PROFILES.bare); expect(h.gpus).toEqual([]); expect(h.cpu.name).toBe('Some CPU'); expect(h.budget.ram).toBeGreaterThan(0); });
  test('corrections by the user win', async () => {
    expect((await build(PROFILES.rtx3060, { cpuOnly: true })).budget).toMatchObject({ gpu: 0, overridden: true });
    expect((await build(PROFILES.laptop, { gpuMemoryGb: 8, ramGb: 64 })).budget).toMatchObject({ overridden: true }); expect((await build(PROFILES.laptop, { gpuMemoryGb: 8 })).budget.gpu).toBeGreaterThan(7 * GB);
  });
});

describe('recommendations', () => {
  const model = (r: ReturnType<typeof advise>, name: string) => r.models.find((m) => m.model.name === name)!;
  test('estimates are close to what was measured on the RTX 3060', async () => {
    const r = advise(await build(PROFILES.rtx3060)); const small = model(r, 'qwen3.5:9b').estimate; const moe = model(r, 'qwen3.6:35b-a3b-coding').estimate;
    expect(small.placement).toBe('gpu'); expect(small.speed!.low).toBeLessThan(40); expect(small.speed!.high).toBeGreaterThan(40); expect(small.needBytes / 1e9).toBeCloseTo(6.5, 0);
    expect(moe.placement).toBe('split'); expect(moe.speed!.low).toBeLessThan(45); expect(moe.speed!.high).toBeGreaterThan(45); expect(moe.speedSource).toBe('estimated');
  });
  test('the strongest model is not chosen when it would be too slow', async () => {
    const r = advise(await build(PROFILES.rtx3060)); expect(r.best).toBe('qwen3.6:35b-a3b-coding'); expect(model(r, 'qwen3.8:27b').estimate.speed!.high).toBeLessThan(10);
    expect(r.picks.find((p) => p.category === 'coding')!.reasons.join(' ')).toMatch(/Qwen3\.8 27B is stronger, but would only reach/);
  });
  test('more hardware gives stronger models, less gives smaller ones', async () => {
    const size = async (p: Profile) => { const r = advise(await build(p)); return model(r, r.best!); };
    const big = await size(PROFILES.radeon); expect(big.quality.coding).toBeGreaterThan(90); expect(big.estimate.placement).toBe('gpu');
    const laptop = await size(PROFILES.laptop); expect(laptop.model.size).toBeLessThan(8e9); expect(laptop.estimate.placement).toBe('cpu');
    expect((await size(PROFILES.dual)).model.size).toBeGreaterThanOrEqual(17e9);
  });
  test('every pick fits, has the skill it is for and explains itself', async () => {
    for (const p of Object.values(PROFILES)) {
      const r = advise(await build(p));
      for (const x of r.picks) { const m = model(r, x.model); expect(m.estimate.placement).not.toBe('none'); expect(x.reasons.length).toBeGreaterThan(1); if (x.category === 'agent') expect(m.model.capabilities).toContain('tools'); if (x.category === 'vision') expect(m.model.capabilities).toContain('vision'); expect(m.estimate.gpuBytes).toBeLessThanOrEqual((await build(p)).budget.gpu); }
    }
  });
  test('a model is not recommended when the drive is full', async () => { const h = await build(PROFILES.rtx3060); h.models.free = 9e9; const r = advise(h); for (const p of r.picks) expect(model(r, p.model).model.size).toBeLessThan(9e9); });
  test('a small computer is told the truth about autonomous work', async () => { const h = await build(PROFILES.bare); const r = advise(h); expect(r.picks.length).toBeGreaterThan(0); expect(r.picks.every((p) => model(r, p.model).model.size < 4e9)).toBe(true); });
  test('measurements replace estimates, tune the others and lower a rating after failed checks', async () => {
    const h = await build(PROFILES.rtx3060); const before = advise(h); const b = { model: 'qwen3.5:9b', hardware: hardwareKey(h), complete: true, createdAt: 5, contextLength: 32768, tokensPerSecond: 20, scores: { tools: 40, coding: 100, instructions: 100, reasoning: 100 } };
    const r = advise(h, [b]); const m = model(r, 'qwen3.5:9b'); expect(m.estimate).toMatchObject({ speed: { low: 20, high: 20 }, speedSource: 'measured' }); expect(m.quality.agent).toBe(59); expect(m.quality.coding).toBe(72); expect(m.warnings.join()).toContain('40%');
    expect(model(r, 'gemma4:12b').estimate.speed!.high).toBeLessThan(model(before, 'gemma4:12b').estimate.speed!.high); expect(r.tuned).toBe(1);
    expect(model(advise(h, [{ ...b, hardware: 'another computer' }]), 'qwen3.5:9b').estimate.speedSource).toBe('estimated');
  });
  test('a longer context needs more memory', async () => { const h = await build(PROFILES.rtx3060); expect(model(advise(h, [], 131072), 'qwen3.5:9b').estimate.needBytes).toBeGreaterThan(model(advise(h, [], 8192), 'qwen3.5:9b').estimate.needBytes); });
});
