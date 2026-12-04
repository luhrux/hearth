import type { GpuInfo, HardwareOverrides, HardwareReport } from '@shared/platform';
import { GB, MB, type Detected, type PlatformAdapter } from './common';
import type { Io } from './io';
import { linux } from './linux';
import { macos } from './macos';
import { windows } from './windows';

export const ADAPTERS: Partial<Record<NodeJS.Platform, PlatformAdapter>> = { win32: windows, linux, darwin: macos };
export async function detect(io: Io): Promise<Detected> {
  const a = ADAPTERS[io.platform]; if (!a) throw new Error(`Hearth cannot read the hardware of ${io.platform} yet.`);
  return a.detect(io);
}

export interface RuntimeGpu { library: string; name: string; total: number }
/** Ollama writes down which graphics cards it will really use. That is better proof than any driver file. */
export function runtimeGpus(log: string): RuntimeGpu[] | null {
  const lines = log.split('\n').filter((l) => l.includes('msg="inference compute"')); if (!lines.length) return null;
  const get = (l: string, k: string) => { const m = new RegExp(`\\s${k}=(?:"([^"]*)"|(\\S+))`).exec(l); return m?.[1] ?? m?.[2] ?? ''; };
  return lines.map((l) => { const m = /([\d.]+) (GiB|MiB)/.exec(get(l, 'total')); return { library: get(l, 'library'), name: get(l, 'description'), total: m ? Number(m[1]) * (m[2] === 'GiB' ? GB : MB) : 0 }; }).filter((g) => g.library.toLowerCase() !== 'cpu');
}

const plain = (s: string) => s.toLowerCase().replace(/\((r|tm)\)|graphics|corporation|\W+/g, '');
const matches = (a: string, b: string) => !!plain(a) && !!plain(b) && (plain(a).includes(plain(b)) || plain(b).includes(plain(a)));
function judge(g: GpuInfo, seen: RuntimeGpu[] | null, cpuOnly: boolean, integrated: boolean): GpuInfo {
  const as = (use: GpuInfo['use'], note: string): GpuInfo => ({ ...g, use, note });
  if (cpuOnly) return as('no', 'You chose to use the processor only.');
  const hit = seen?.find((x) => matches(x.name, g.name));
  if (hit) return as('confirmed', `The AI runtime uses this card through ${hit.library}.`);
  if (g.vendor === 'Apple') return as('expected', 'Shares the memory of the computer, so most of it can hold models.');
  if (g.kind === 'integrated') {
    if (!integrated) return as('no', 'Integrated graphics share the normal memory and are rarely faster than the processor, so the AI runtime skips them.');
    return seen ? as('no', 'Switched on, but the AI runtime did not accept it.') : as('expected', 'Switched on. Start the AI runtime to see whether it works.');
  }
  if (seen) return as('no', g.vendor === 'AMD' ? 'The AI runtime did not accept this card. A newer driver can help. Older Radeon cards are not supported.' : 'The AI runtime did not accept this card. Update the graphics driver, restart the runtime and refresh.');
  if (g.vramTotal && g.vramTotal < 2 * GB) return as('no', 'Has too little memory to help.');
  if (!g.backends.length) return as('no', 'The driver offers none of the interfaces the AI runtime needs. Install the driver from the maker of the card.');
  return as('expected', 'Should work. This is confirmed once the AI runtime has started.');
}

/** Memory that stays free for the operating system, the browser and everything else. */
export const reserveRam = (total: number) => Math.min(16 * GB, Math.max(3.5 * GB, total * 0.28));
export const reserveGpu = (total: number) => Math.min(2.5 * GB, Math.max(0.7 * GB, total * 0.08));

export interface ReportInput { detected: Detected; overrides: HardwareOverrides; integrated: boolean; seen: RuntimeGpu[] | null; modelsDir: string; space: (dir: string) => { total: number; free: number } | null }
export function report({ detected: d, overrides: o, integrated, seen, modelsDir, space }: ReportInput): HardwareReport {
  const gpus = d.gpus.map((g) => judge(g, seen, o.cpuOnly, integrated)); const used = gpus.filter((g) => g.use !== 'no'); const manual = !o.cpuOnly && o.gpuMemoryGb > 0;
  const vram = manual ? o.gpuMemoryGb * GB : used.reduce((n, g) => n + g.vramTotal, 0); const reservedGpu = !vram ? 0 : manual ? reserveGpu(vram) : used.reduce((n, g) => n + reserveGpu(g.vramTotal), 0);
  const ramTotal = o.ramGb > 0 ? o.ramGb * GB : d.ram.total; const reservedRam = reserveRam(ramTotal);
  // On Apple chips graphics and programs share one memory, so it must not be counted twice.
  const gpu = Math.max(0, d.unified && vram ? Math.min(vram, ramTotal - reservedRam) : vram - reservedGpu); const ram = Math.max(0, ramTotal - reservedRam - (d.unified ? gpu : 0));

  const unix = (p: string) => p.toLowerCase().replace(/\\/g, '/').replace(/\/$/, ''); const inside = (m: string) => `${unix(modelsDir)}/`.startsWith(`${unix(m)}/`);
  const drive = d.drives.filter((x) => inside(x.mount)).sort((a, b) => b.mount.length - a.mount.length)[0]; const free = (drive && space(drive.mount)?.free) ?? drive?.free ?? space(modelsDir)?.free ?? -1;

  const notes: string[] = [];
  if (!used.length && !o.cpuOnly && !manual) notes.push('No graphics card can be used for models here, so they run on the processor. Small models still work well.');
  if (used.length > 1) notes.push('Models that are too large for one graphics card are spread over several.');
  if (new Set(used.map((g) => g.vendor)).size > 1) notes.push('Graphics cards from different makers may not be able to share one model. Large models can then need more normal memory than shown.');
  if (d.cpu.arch === 'x64' && d.cpu.features.length && !d.cpu.features.includes('AVX2')) notes.push('This processor has no AVX2 instructions, which makes everything that runs on it slow.');
  if (drive?.kind === 'Hard disk') notes.push(`Models are stored on a hard disk (${drive.name}). They load many times faster from an SSD.`);
  if (d.ram.modules === 1) notes.push('Only one memory module was found. A second one would roughly double the speed of models that run partly on the processor.');
  if (d.os.support === 'untested') notes.push(`Hearth has not been tested on ${d.os.name} (${d.os.arch}).`);
  return {
    os: d.os, cpu: d.cpu, gpus, ram: d.ram, drives: d.drives.map(({ mount: _mount, ...x }) => x), models: { folder: modelsDir, drive: drive?.name ?? '', free, kind: drive?.kind ?? 'Unknown' },
    budget: { gpu, ram, reservedGpu, reservedRam, unified: d.unified, overridden: o.cpuOnly || manual || o.ramGb > 0 }, runtimeSeen: !!seen, notes, checkedAt: Date.now(),
  };
}
