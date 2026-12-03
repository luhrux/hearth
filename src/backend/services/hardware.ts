import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import type { HardwareStatus } from '@shared/types';

const run = (f: string, a: string[]) => new Promise<string>((r) => execFile(f, a, { windowsHide: true, timeout: 5000 }, (e, out) => r(e ? '' : out)));
export async function hardware(loaded: HardwareStatus['loaded']): Promise<HardwareStatus> {
  const out = await run('nvidia-smi', ['--query-gpu=name,driver_version,memory.total,memory.used,utilization.gpu,temperature.gpu', '--format=csv,noheader,nounits']);
  const g = out.trim().split('\n')[0]?.split(',').map((x) => x.trim()); const MB = 1048576;
  const disks = 'CDEFGH'.split('').flatMap((d) => { try { const s = fs.statfsSync(`${d}:\\`); return [{ name: `${d}:`, free: s.bavail * s.bsize }]; } catch { return []; } });
  return {
    os: `${os.version()} ${os.release()}`, cpu: os.cpus()[0]?.model.trim() ?? '', cores: os.cpus().length, ramTotal: os.totalmem(), ramFree: os.freemem(),
    gpu: g && g.length >= 6 ? { name: g[0], driver: g[1], vramTotal: Number(g[2]) * MB, vramUsed: Number(g[3]) * MB, utilization: Number(g[4]) || 0, temperature: Number(g[5]) || 0 } : null, loaded, disks,
  };
}
