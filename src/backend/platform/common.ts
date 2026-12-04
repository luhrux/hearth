import type { CpuInfo, DriveInfo, GpuInfo, GpuVendor, OsInfo, RamInfo } from '@shared/platform';
import type { Io } from './io';

export interface Detected { os: OsInfo; cpu: CpuInfo; gpus: GpuInfo[]; ram: RamInfo; drives: (DriveInfo & { mount: string })[]; unified: boolean }
/** One per operating system. To support another one, write an adapter and register it in index.ts. */
export interface PlatformAdapter { detect(io: Io): Promise<Detected> }

export const MB = 1048576;
export const GB = 1073741824;

export function cpuVendor(name: string): CpuInfo['vendor'] {
  if (/apple/i.test(name)) return 'Apple';
  if (/qualcomm|snapdragon/i.test(name)) return 'Qualcomm';
  if (/\bamd\b|authenticamd|ryzen|epyc|threadripper/i.test(name)) return 'AMD';
  if (/intel|xeon/i.test(name)) return 'Intel';
  return /arm|neoverse|cortex/i.test(name) ? 'ARM' : 'Other';
}
export function gpuVendor(text: string): GpuVendor {
  if (/ven_10de|0x10de|nvidia|geforce|quadro|\brtx\b/i.test(text)) return 'NVIDIA';
  if (/ven_1002|ven_1022|0x1002|\bamd\b|radeon|advanced micro/i.test(text)) return 'AMD';
  if (/ven_8086|0x8086|intel|\barc\b|iris/i.test(text)) return 'Intel';
  return /apple/i.test(text) ? 'Apple' : 'Other';
}
/** Integrated graphics share the normal memory. No system reports this reliably, but the names do. */
export function isIntegrated(name: string, vendor: GpuVendor, vram: number) {
  if (vendor === 'NVIDIA') return false;
  if (vendor === 'Intel') return !/\barc\b.*\b[ab]\d{2,3}\b|\b(data center|flex|max)\b/i.test(name);
  if (vendor === 'AMD') return !/\brx\s?\d{3,4}|radeon pro|radeon vii|instinct|firepro|\br[79] (\d{3}|fury)/i.test(name);
  return vram < 2 * GB;
}

export const SMI_ARGS = ['--query-gpu=name,driver_version,memory.total,memory.used,utilization.gpu,temperature.gpu', '--format=csv,noheader,nounits'];
/** nvidia-smi lists every NVIDIA card with the same fields on Windows and Linux. */
export function parseSmi(out: string): GpuInfo[] {
  const num = (x: string | undefined) => { const n = Number(x); return x && Number.isFinite(n) ? n : null; };
  const mb = (x: string) => { const n = num(x); return n === null ? null : n * MB; };
  return out.trim().split('\n').map((l) => l.split(',').map((x) => x.trim())).filter((f) => f.length >= 6 && num(f[2]) !== null).map((f) => ({
    name: f[0], vendor: 'NVIDIA', kind: 'discrete', driver: f[1], vramTotal: mb(f[2])!, vramUsed: mb(f[3]), utilization: num(f[4]), temperature: num(f[5]), backends: ['CUDA'], use: 'expected', note: '',
  }));
}
