import type { CatalogModel, GpuInfo, HardwareReport, Placement } from '@shared/platform';

// Memory bandwidth in GB/s from the makers' data sheets. Writing one token means reading the active part of the model once,
// so bandwidth limits the speed much more than computing power does.
const BANDWIDTH: [RegExp, number][] = [
  [/5090.*laptop/i, 896], [/5080.*laptop/i, 896], [/5070 ti.*laptop/i, 672], [/5070.*laptop/i, 448], [/4090.*laptop/i, 576], [/4080.*laptop/i, 432], [/40[67]0.*laptop/i, 256], [/30[78]0.*laptop/i, 448], [/3060.*laptop/i, 336], [/4050/i, 192], [/3050/i, 168],
  [/5090/i, 1792], [/5080/i, 960], [/5070 ti/i, 896], [/5070/i, 672], [/5060/i, 448], [/5050/i, 320], [/4090/i, 1008], [/4080/i, 717], [/4070 ti super/i, 672], [/4070/i, 504], [/4060 ti/i, 288], [/4060/i, 272],
  [/3090 ti/i, 1008], [/3090/i, 936], [/3080/i, 760], [/3070 ti/i, 608], [/30[67]0 ti/i, 448], [/3070/i, 448], [/3060/i, 360], [/2080 ti/i, 616], [/20[78]0/i, 448], [/2060/i, 336], [/1660 (ti|super)/i, 288], [/1660|1650/i, 160], [/1080 ti/i, 484], [/1080/i, 320], [/1070/i, 256], [/1060/i, 192], [/1050/i, 112],
  [/rtx pro 6000/i, 1792], [/rtx 6000 ada/i, 960], [/rtx a6000/i, 768], [/rtx a5000/i, 768], [/rtx a4000/i, 448], [/h100|h200/i, 3350], [/a100/i, 1935], [/\bl40/i, 864], [/\bt4\b/i, 320],
  [/9070 xt/i, 645], [/9070/i, 560], [/9060/i, 320], [/7900 xtx/i, 960], [/7900 xt/i, 800], [/7900 gre/i, 576], [/7800 xt/i, 624], [/7700 xt/i, 432], [/7600/i, 288], [/69[05]0/i, 512], [/6800/i, 512], [/67[05]0/i, 384], [/66[05]0/i, 256], [/6500|6400/i, 128], [/radeon vii/i, 1024],
  [/\bb580/i, 456], [/\bb570/i, 380], [/\ba770/i, 560], [/\ba750/i, 512], [/\ba580/i, 512], [/\ba380/i, 186],
  [/m[1-5] ultra/i, 800], [/m[45] max/i, 546], [/m[1-3] max/i, 400], [/m[45] pro/i, 273], [/m3 pro/i, 150], [/m[12] pro/i, 200], [/apple m5/i, 153], [/apple m4/i, 120], [/apple m[23]/i, 100], [/apple m1/i, 68],
];
/** Unknown cards get a careful guess from their memory size, and the report says that the estimate is rough. */
export function gpuBandwidth(g: Pick<GpuInfo, 'name' | 'vramTotal' | 'kind'>): { gbps: number; known: boolean } {
  const hit = BANDWIDTH.find(([re]) => re.test(g.name)); if (hit) return { gbps: hit[1], known: true };
  if (g.kind === 'integrated') return { gbps: 50, known: false };
  const gb = g.vramTotal / 2 ** 30; return { gbps: gb >= 20 ? 600 : gb >= 14 ? 400 : gb >= 10 ? 320 : gb >= 7 ? 250 : 130, known: false };
}
/** Two memory channels are assumed, because nearly every desktop and laptop has them. One module means one channel. */
export function ramBandwidth(h: Pick<HardwareReport, 'ram' | 'cpu'>): number {
  const speed = h.ram.speed || (h.cpu.features.includes('AVX2') || h.cpu.arch === 'arm64' ? 3200 : 1600); const channels = h.ram.modules === 1 ? 1 : h.ram.modules >= 8 ? 8 : 2;
  return (speed * 8 * channels) / 1000;
}

// Shares of the theoretical bandwidth that are really reached. Measured on an RTX 3060 with DDR4-3200 and described in docs/MODELS.md.
const GPU_EFFICIENCY = { NVIDIA: 0.58, AMD: 0.46, Intel: 0.36, Apple: 0.55, Other: 0.35 } as const;
const CPU_EFFICIENCY = 0.58;
/** Even the smallest model needs this long per token for everything that is not reading weights. */
const OVERHEAD = 0.0025;

/** Bytes that are read for one token. Models with experts use only a few of them at a time, which makes them fast for their size. */
export function activeBytes(m: CatalogModel) {
  const text = m.size - m.projector; const experts = text * m.expertShare; const rest = Math.max(0, text * (1 - m.expertShare - m.lookupShare));
  return { rest, experts: m.experts ? (experts * m.expertsUsed) / m.experts : experts, expertBytes: experts };
}

export function estimateSpeed(m: CatalogModel, h: HardwareReport, place: { placement: Placement; gpuBytes: number; needBytes: number }): { low: number; high: number } | null {
  if (place.placement === 'none') return null;
  const used = h.gpus.filter((g) => g.use !== 'no'); const bw = used.map((g) => ({ ...gpuBandwidth(g), share: GPU_EFFICIENCY[g.vendor], size: g.vramTotal || 1 }));
  // Several cards work one after another, so the average counts. Without a known card the size the user typed in decides.
  const total = bw.reduce((n, b) => n + b.size, 0); const gpuSpeed = (bw.length ? total / bw.reduce((n, b) => n + b.size / (b.gbps * b.share), 0) : gpuBandwidth({ name: '', vramTotal: h.budget.gpu, kind: 'discrete' }).gbps * 0.5) * 1e9;
  // Reading from memory is the limit on fast processors, calculating is the limit on small ones.
  const simd = h.cpu.features.includes('AVX-512') ? 8 : h.cpu.features.includes('AVX2') || h.cpu.arch === 'arm64' ? 6 : 1.5; const cpuSpeed = Math.min(ramBandwidth(h) * CPU_EFFICIENCY, h.cpu.cores * simd) * 1e9;

  const a = activeBytes(m); let onGpu: number; let onCpu: number;
  if (place.placement === 'gpu') { onGpu = a.rest + a.experts; onCpu = 0; } else if (place.placement === 'cpu') { onGpu = 0; onCpu = a.rest + a.experts; } else if (m.experts) {
    // The runtime keeps the always active part on the graphics card and moves experts to normal memory first.
    const outside = place.needBytes - place.gpuBytes; const expertsOut = a.expertBytes ? Math.min(1, outside / a.expertBytes) : 0; const restOut = a.rest ? Math.min(1, Math.max(0, outside - a.expertBytes) / a.rest) : 0;
    onGpu = a.rest * (1 - restOut) + a.experts * (1 - expertsOut); onCpu = a.rest * restOut + a.experts * expertsOut;
  } else { const share = place.gpuBytes / place.needBytes; onGpu = a.rest * share; onCpu = a.rest * (1 - share); }
  const tps = 1 / (onGpu / gpuSpeed + onCpu / cpuSpeed + OVERHEAD); const rough = bw.some((b) => !b.known) || (place.placement !== 'gpu' && !h.ram.speed) ? 0.45 : 0.25;
  return { low: tps * (1 - rough), high: tps * (1 + rough * 0.8) };
}
