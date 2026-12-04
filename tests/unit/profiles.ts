import { GB } from '../../src/backend/platform/common';
import type { Io } from '../../src/backend/platform/io';

// Computers that Hearth has never run on. The answers follow the format of the real tools.
export interface Profile { io: Io; modelsDir: string; log?: string }
interface Fake { ram: number; threads?: number; cpu?: string; run?: Record<string, string>; files?: Record<string, string>; dirs?: Record<string, string[]>; space?: Record<string, [number, number]> }

const io = (platform: NodeJS.Platform, f: Fake, arch = 'x64'): Io => ({
  platform, arch, release: '10.0.26100', osVersion: 'Some OS', cpus: () => Array.from({ length: f.threads ?? 8 }, () => ({ model: f.cpu ?? 'Some CPU' })), totalmem: () => f.ram * GB, freemem: () => f.ram * GB * 0.6,
  run: async (file) => f.run?.[file] ?? '', read: (p) => f.files?.[p] ?? '', list: (d) => f.dirs?.[d] ?? [], exists: (p) => !!f.files && p in f.files,
  space: (d) => { const s = f.space?.[d]; return s ? { total: s[0] * GB, free: s[1] * GB } : null; },
});

interface Win { cpu: string; maker: string; cores: number; threads: number; features?: string[]; gpus: { name: string; id: string; vram: number }[]; ram: number; speed: number; modules?: number; type?: number; smi?: string; rocm?: boolean; hdd?: boolean }
const win = (w: Win): Io => io('win32', {
  ram: w.ram, threads: w.threads, cpu: w.cpu, space: { 'C:\\': [930, 300], 'D:\\': [1800, 900] },
  run: {
    'nvidia-smi': w.smi ?? '',
    'powershell.exe': JSON.stringify({
      cpu: { Name: `${w.cpu}   `, Manufacturer: w.maker, NumberOfCores: w.cores, NumberOfLogicalProcessors: w.threads }, features: w.features ?? ['SSE4.2', 'AVX', 'AVX2'],
      gpu: [...w.gpus.map((g) => ({ Name: g.name, PNPDeviceID: `PCI\\VEN_${g.id}&DEV_0000`, DriverVersion: '32.0.1', AdapterRAM: Math.min(g.vram * GB, 4293918720) })), { Name: 'Virtual Display', PNPDeviceID: 'ROOT\\DISPLAY', AdapterRAM: 0 }],
      reg: w.gpus.map((g) => ({ name: g.name, adapter: g.name, vram: g.vram * GB })), ram: Array.from({ length: w.modules ?? 2 }, () => ({ Capacity: 1, ConfiguredClockSpeed: w.speed, SMBIOSMemoryType: w.type ?? 26 })),
      disks: [{ DeviceId: '0', Media: 'SSD', Bus: 'NVMe' }, ...(w.hdd ? [{ DeviceId: '1', Media: 'HDD', Bus: 'SATA' }] : [])], parts: w.hdd ? [{ DiskNumber: 0, Letter: 'C' }, { DiskNumber: 1, Letter: 'D' }] : { DiskNumber: 0, Letter: 'C' },
      volumes: [{ DeviceID: 'C:', DriveType: 3, Size: 930 * GB, FreeSpace: 300 * GB }, ...(w.hdd ? [{ DeviceID: 'D:', DriveType: 3, Size: 1800 * GB, FreeSpace: 900 * GB }] : [])], vulkan: true, rocm: !!w.rocm, cuda: !!w.smi, os: { Caption: 'Microsoft Windows 11 Home', Version: '10.0.26100', BuildNumber: '26100' },
    }),
  },
});

export const LOG_3060 = 'time=x level=INFO source=types.go:32 msg="inference compute" id=0 filter_id=0 library=CUDA compute=8.6 name=CUDA0 description="NVIDIA GeForce RTX 3060" libdirs=ollama,cuda_v13 driver=13.5 pci_id=0000:07:00.0 type=discrete total="12.0 GiB" available="11.0 GiB"\n';
const ryzen = { cpu: 'AMD Ryzen 9 5900X 12-Core Processor', maker: 'AuthenticAMD', cores: 12, threads: 24 };

export const PROFILES: Record<'rtx3060' | 'radeon' | 'arc' | 'laptop' | 'dual' | 'linux' | 'mac' | 'bare', Profile> = {
  rtx3060: { modelsDir: 'D:\\models', log: LOG_3060, io: win({ ...ryzen, ram: 32, speed: 3200, hdd: true, gpus: [{ name: 'NVIDIA GeForce RTX 3060', id: '10DE', vram: 12 }], smi: 'NVIDIA GeForce RTX 3060, 616.40, 12288, 1100, 4, 45\r\n' }) },
  radeon: { modelsDir: 'C:\\Users\\x\\models', io: win({ cpu: 'AMD Ryzen 7 9800X3D 8-Core Processor', maker: 'AuthenticAMD', cores: 8, threads: 16, features: ['SSE4.2', 'AVX', 'AVX2', 'AVX-512'], ram: 64, speed: 6000, type: 34, rocm: true, gpus: [{ name: 'AMD Radeon RX 7900 XTX', id: '1002', vram: 24 }, { name: 'AMD Radeon(TM) Graphics', id: '1002', vram: 0.5 }] }) },
  arc: { modelsDir: 'C:\\models', io: win({ cpu: 'Intel(R) Core(TM) i5-14400F', maker: 'GenuineIntel', cores: 10, threads: 16, ram: 32, speed: 5200, type: 34, gpus: [{ name: 'Intel(R) Arc(TM) B580 Graphics', id: '8086', vram: 12 }] }) },
  laptop: { modelsDir: 'C:\\models', io: win({ cpu: '12th Gen Intel(R) Core(TM) i5-1235U', maker: 'GenuineIntel', cores: 10, threads: 12, ram: 16, speed: 3200, gpus: [{ name: 'Intel(R) Iris(R) Xe Graphics', id: '8086', vram: 0.125 }] }) },
  dual: { modelsDir: 'C:\\models', io: win({ ...ryzen, ram: 128, speed: 3200, modules: 4, gpus: [], smi: 'NVIDIA GeForce RTX 3090, 616.40, 24576, 900, 1, 40\nNVIDIA GeForce RTX 3090, 616.40, 24576, 10, 0, 38\n' }) },
  linux: {
    modelsDir: '/data/models', io: io('linux', {
      ram: 32, threads: 4, space: { '/': [400, 100], '/data': [4000, 2000] },
      run: { lspci: '00:02.0 Host bridge: Something\n03:00.0 VGA compatible controller: Advanced Micro Devices, Inc. [AMD/ATI] Navi 32 [Radeon RX 7800 XT / 7700 XT] (rev c8)\n', lsblk: JSON.stringify({ blockdevices: [{ name: 'nvme0n1', rota: false, tran: 'nvme', rm: false, mountpoint: null, children: [{ name: 'nvme0n1p1', mountpoint: '/boot/efi' }, { name: 'nvme0n1p2', mountpoint: '/' }] }, { name: 'sda', rota: true, tran: 'sata', rm: false, mountpoint: '/data' }] }) },
      dirs: { '/sys/class/drm': ['card1', 'card1-DP-1', 'renderD128', 'version'] },
      files: {
        '/proc/cpuinfo': [0, 1, 2, 3].map((n) => `processor\t: ${n}\nvendor_id\t: AuthenticAMD\nmodel name\t: AMD Ryzen 3 3200G\nphysical id\t: 0\ncore id\t\t: ${n % 2}\nflags\t\t: fpu sse4_2 avx avx2`).join('\n\n'), '/proc/meminfo': `MemTotal:       ${32 * 1048576} kB\nMemFree:        1000 kB\nMemAvailable:   ${20 * 1048576} kB\n`, '/etc/os-release': 'NAME="Ubuntu"\nPRETTY_NAME="Ubuntu 26.04 LTS"\n',
        '/sys/class/drm/card1/device/vendor': '0x1002\n', '/sys/class/drm/card1/device/uevent': 'DRIVER=amdgpu\nPCI_SLOT_NAME=0000:03:00.0\n', '/sys/class/drm/card1/device/mem_info_vram_total': `${16 * GB}\n`, '/sys/class/drm/card1/device/mem_info_vram_used': `${GB}\n`, '/sys/class/drm/card1/device/gpu_busy_percent': '3\n', '/dev/kfd': '', '/usr/share/vulkan/icd.d': '',
      },
    }),
  },
  mac: { modelsDir: '/Users/x/models', io: io('darwin', { ram: 32, space: { '/': [900, 400] }, run: { sysctl: `machdep.cpu.brand_string: Apple M4 Pro\nhw.physicalcpu: 14\nhw.logicalcpu: 14\nhw.memsize: ${32 * GB}\nhw.optional.neon: 1\n`, system_profiler: JSON.stringify({ SPDisplaysDataType: [{ _name: 'Apple M4 Pro', sppci_model: 'Apple M4 Pro' }] }), sw_vers: '26.1\n', diskutil: '   Protocol:    Apple Fabric\n   Solid State:    Yes\n' } }, 'arm64') },
  bare: { modelsDir: 'C:\\models', io: io('win32', { ram: 8, threads: 4, space: { 'C:\\': [200, 60] } }) },
};
