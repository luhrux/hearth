import type { GpuInfo } from '@shared/platform';
import { cpuVendor, gpuVendor, GB, MB, type PlatformAdapter } from './common';
import { asList, json } from './io';

const FLAGS = [['hw.optional.neon', 'NEON'], ['hw.optional.arm.FEAT_DotProd', 'ARM dot product'], ['hw.optional.avx2_0', 'AVX2'], ['hw.optional.avx512f', 'AVX-512']];

export const macos: PlatformAdapter = {
  async detect(io) {
    const [sys, display, version, disk] = await Promise.all([
      io.run('sysctl', ['machdep.cpu.brand_string', 'hw.physicalcpu', 'hw.logicalcpu', 'hw.memsize', 'hw.optional']), io.run('system_profiler', ['SPDisplaysDataType', '-json'], 20000),
      io.run('sw_vers', ['-productVersion']), io.run('diskutil', ['info', '/']),
    ]);
    const get = (k: string) => sys.split('\n').find((l) => l.startsWith(`${k}:`))?.slice(k.length + 1).trim() ?? '';
    const name = get('machdep.cpu.brand_string') || io.cpus()[0]?.model || 'Unknown processor'; const total = Number(get('hw.memsize')) || io.totalmem();
    const gpus = asList<any>(json<any>(display, {}).SPDisplaysDataType).map((g): GpuInfo => {
      const n = String(g.sppci_model ?? g._name ?? 'Graphics'); const vendor = gpuVendor(n); const m = /([\d.]+)\s*(GB|MB)/i.exec(String(g.spdisplays_vram ?? g.spdisplays_vram_shared ?? ''));
      // macOS lets the graphics part of Apple chips use about two thirds to three quarters of the shared memory.
      const vramTotal = vendor === 'Apple' ? Math.floor(total * (total > 36 * GB ? 0.75 : 0.67)) : m ? Number(m[1]) * (/gb/i.test(m[2]) ? GB : MB) : 0;
      return { name: n, vendor, kind: vendor === 'Apple' || vendor === 'Intel' ? 'integrated' : 'discrete', driver: 'part of macOS', vramTotal, vramUsed: null, utilization: null, temperature: null, backends: ['Metal'], use: 'expected', note: '' };
    });
    const s = io.space('/'); const ssd = /Solid State:\s*(Yes|No)/i.exec(disk)?.[1].toLowerCase();
    return {
      os: { platform: 'darwin', name: 'macOS', version: version.trim() || io.release, arch: io.arch, support: 'untested' },
      cpu: { name, vendor: cpuVendor(name), arch: io.arch, cores: Number(get('hw.physicalcpu')) || io.cpus().length, threads: Number(get('hw.logicalcpu')) || io.cpus().length, features: FLAGS.filter(([k]) => get(k) === '1').map(([, n]) => n) },
      gpus, ram: { total, free: io.freemem(), speed: 0, modules: 0, type: '' },
      drives: s ? [{ name: '/', mount: '/', ...s, kind: ssd === 'yes' ? (/Protocol:\s*(Apple Fabric|PCI)/i.test(disk) ? 'NVMe SSD' : 'SSD') : ssd === 'no' ? 'Hard disk' : 'Unknown' }] : [], unified: /apple/i.test(name),
    };
  },
};
