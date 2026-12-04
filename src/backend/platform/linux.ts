import type { DriveInfo, GpuInfo } from '@shared/platform';
import { cpuVendor, gpuVendor, isIntegrated, parseSmi, SMI_ARGS, type Detected, type PlatformAdapter } from './common';
import { asList, json, type Io } from './io';

const DRM = '/sys/class/drm';
const FLAGS = [['sse4_2', 'SSE4.2'], ['avx', 'AVX'], ['avx2', 'AVX2'], ['avx512f', 'AVX-512'], ['asimd', 'NEON'], ['asimddp', 'ARM dot product']];

function sysGpus(io: Io, names: string, skipNvidia: boolean): GpuInfo[] {
  const vulkan = io.exists('/usr/share/vulkan/icd.d') || io.exists('/etc/vulkan/icd.d');
  return io.list(DRM).filter((d) => /^card\d+$/.test(d)).flatMap((card): GpuInfo[] => {
    const dir = `${DRM}/${card}/device`; const num = (f: string) => { const t = io.read(`${dir}/${f}`).trim(); return t ? Number(t) : null; };
    const id = io.read(`${dir}/vendor`).trim(); const vendor = gpuVendor(id);
    if (!id || (vendor === 'NVIDIA' && skipNvidia)) return [];
    const slot = /PCI_SLOT_NAME=(?:0000:)?(\S+)/.exec(io.read(`${dir}/uevent`))?.[1]; const line = slot && names.split('\n').find((l) => l.replace(/^0000:/, '').startsWith(slot));
    const name = line ? line.replace(/^\S+\s+[^:]+:\s*/, '').replace(/\s*\(rev \w+\)$/, '') : `${vendor} graphics`; const vramTotal = num('mem_info_vram_total') ?? 0;
    return [{
      name, vendor, kind: isIntegrated(name, vendor, vramTotal) ? 'integrated' : 'discrete', driver: io.read(`${dir}/driver/module/version`).trim() || 'part of the kernel', vramTotal, vramUsed: num('mem_info_vram_used'), utilization: num('gpu_busy_percent'), temperature: null,
      backends: [...(vendor === 'AMD' && io.exists('/dev/kfd') ? ['ROCm' as const] : []), ...(vulkan ? ['Vulkan' as const] : [])], use: 'expected', note: '',
    }];
  });
}

export const linux: PlatformAdapter = {
  async detect(io) {
    const [smi, names, blocks] = await Promise.all([io.run('nvidia-smi', SMI_ARGS), io.run('lspci', []), io.run('lsblk', ['-J', '-b', '-o', 'NAME,ROTA,TRAN,RM,MOUNTPOINT'])]);
    const info = io.read('/proc/cpuinfo'); const mem = io.read('/proc/meminfo'); const release = io.read('/etc/os-release');
    const field = (k: string) => new RegExp(`^${k}\\s*:\\s*(.+)$`, 'm').exec(info)?.[1].trim() ?? ''; const kb = (k: string) => Number(new RegExp(`^${k}:\\s+(\\d+)`, 'm').exec(mem)?.[1] ?? 0) * 1024;
    const flags = new Set((field('flags') || field('Features')).split(/\s+/)); const name = field('model name') || io.cpus()[0]?.model || 'Unknown processor'; const threads = io.cpus().length;
    const cores = new Set(info.split(/\n\n/).flatMap((b) => { const core = /^core id\s*:\s*(\d+)/m.exec(b); return core ? [`${/^physical id\s*:\s*(\d+)/m.exec(b)?.[1] ?? 0}-${core[1]}`] : []; }));

    const drives: Detected['drives'] = [];
    const kind = (d: any): DriveInfo['kind'] => (d.rm && d.rm !== '0' ? 'Removable' : d.tran === 'nvme' || /^nvme/.test(d.name) ? 'NVMe SSD' : d.rota && d.rota !== '0' ? 'Hard disk' : 'SSD');
    const walk = (b: any, disk: any) => {
      if (b.mountpoint && !/^\/(boot|snap|efi)|^\[/.test(b.mountpoint)) { const s = io.space(b.mountpoint); if (s) drives.push({ name: b.mountpoint, mount: b.mountpoint, ...s, kind: kind(disk) }); }
      asList<any>(b.children).forEach((c) => walk(c, disk));
    };
    asList<any>(json<any>(blocks, {}).blockdevices).forEach((d) => walk(d, d));
    if (!drives.length) { const s = io.space('/'); if (s) drives.push({ name: '/', mount: '/', ...s, kind: 'Unknown' }); }

    const nvidia = parseSmi(smi);
    return {
      os: { platform: 'linux', name: /^PRETTY_NAME="?([^"\n]+)/m.exec(release)?.[1] ?? 'Linux', version: io.release, arch: io.arch, support: 'untested' },
      cpu: { name, vendor: cpuVendor(`${name} ${field('vendor_id')}`), arch: io.arch, cores: cores.size || threads, threads, features: FLAGS.filter(([f]) => flags.has(f)).map(([, n]) => n) },
      gpus: [...nvidia, ...sysGpus(io, names, nvidia.length > 0)],
      // MemAvailable also counts memory the system can give back at once.
      ram: { total: kb('MemTotal') || io.totalmem(), free: kb('MemAvailable') || io.freemem(), speed: 0, modules: 0, type: '' }, drives, unified: false,
    };
  },
};
