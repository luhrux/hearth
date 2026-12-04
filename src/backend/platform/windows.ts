import type { DriveInfo, GpuInfo } from '@shared/platform';
import { cpuVendor, gpuVendor, isIntegrated, parseSmi, SMI_ARGS, type PlatformAdapter } from './common';
import { asList, json } from './io';

// Read only. WMI reports at most 4 GB of graphics memory, so the real size comes from the display driver's registry entry.
const SCRIPT = String.raw`
$ErrorActionPreference='SilentlyContinue'; $ProgressPreference='SilentlyContinue'; [Console]::OutputEncoding=[Text.Encoding]::UTF8; $r=@{}
$r.cpu=@(Get-CimInstance Win32_Processor | Select-Object Name,Manufacturer,NumberOfCores,NumberOfLogicalProcessors)
$f=@(); try { $k=Add-Type -PassThru -Name Cpu -Namespace Hearth -MemberDefinition '[DllImport("kernel32.dll")] public static extern bool IsProcessorFeaturePresent(uint f);'
foreach($p in @(@(38,'SSE4.2'),@(39,'AVX'),@(40,'AVX2'),@(41,'AVX-512'),@(19,'NEON'),@(43,'ARM dot product'))) { if ($k::IsProcessorFeaturePresent($p[0])) { $f+=$p[1] } } } catch {}
$r.features=$f
$r.gpu=@(Get-CimInstance Win32_VideoController | Select-Object Name,PNPDeviceID,DriverVersion,AdapterRAM)
$r.reg=@(Get-ChildItem 'HKLM:\SYSTEM\CurrentControlSet\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}' | Where-Object PSChildName -match '^\d{4}$' | ForEach-Object { $p=Get-ItemProperty $_.PSPath; @{ name=[string]$p.DriverDesc; adapter=[string]$p.'HardwareInformation.AdapterString'; vram=[double]($p.'HardwareInformation.qwMemorySize') } })
$r.ram=@(Get-CimInstance Win32_PhysicalMemory | Select-Object Capacity,ConfiguredClockSpeed,SMBIOSMemoryType)
$r.disks=@(Get-PhysicalDisk | Select-Object DeviceId,@{n='Media';e={[string]$_.MediaType}},@{n='Bus';e={[string]$_.BusType}})
$r.parts=@(Get-Partition | Where-Object DriveLetter | Select-Object DiskNumber,@{n='Letter';e={[string]$_.DriveLetter}})
$r.volumes=@(Get-CimInstance Win32_LogicalDisk | Where-Object { $_.DriveType -in 2,3 -and $_.Size } | Select-Object DeviceID,DriveType,Size,FreeSpace)
$s=Join-Path $env:SystemRoot 'System32'; $r.vulkan=Test-Path (Join-Path $s 'vulkan-1.dll'); $r.rocm=[bool](Get-ChildItem $s -Filter 'amdhip64*.dll'); $r.cuda=Test-Path (Join-Path $s 'nvcuda.dll')
$r.os=(Get-CimInstance Win32_OperatingSystem | Select-Object Caption,Version,BuildNumber)
$r | ConvertTo-Json -Depth 4 -Compress`;
export const WINDOWS_PROBE = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(SCRIPT, 'utf16le').toString('base64')];

const MEMORY: Record<number, string> = { 20: 'DDR', 21: 'DDR2', 24: 'DDR3', 26: 'DDR4', 30: 'LPDDR4', 34: 'DDR5', 35: 'LPDDR5' };
const same = (a: string, b: string) => !!a && a.toLowerCase().replace(/\W+/g, '') === b.toLowerCase().replace(/\W+/g, '');
const sum = (list: any[], key: string) => list.reduce((n, x) => n + (Number(x[key]) || 0), 0);

export const windows: PlatformAdapter = {
  async detect(io) {
    const [raw, smi] = await Promise.all([io.run('powershell.exe', WINDOWS_PROBE, 30000), io.run('nvidia-smi', SMI_ARGS)]);
    const r = json<any>(raw, {}); const cpus = asList<any>(r.cpu); const nvidia = parseSmi(smi); const reg = asList<any>(r.reg);
    const cpuName = String(cpus[0]?.Name ?? io.cpus()[0]?.model ?? 'Unknown processor').replace(/\s+/g, ' ').trim();

    // Remote desktops and virtual displays also count as video controllers, but only real cards sit on the PCI bus.
    const others = asList<any>(r.gpu).filter((g) => /^PCI\\/i.test(String(g.PNPDeviceID))).flatMap((g): GpuInfo[] => {
      const name = String(g.Name); const vendor = gpuVendor(`${g.PNPDeviceID} ${name}`);
      if (vendor === 'NVIDIA' && nvidia.length) return [];
      const entry = reg.find((x) => (same(x.adapter, name) || same(x.name, name)) && x.vram > 0); const vramTotal = entry?.vram || Math.max(0, Number(g.AdapterRAM) || 0);
      return [{
        name, vendor, kind: isIntegrated(name, vendor, vramTotal) ? 'integrated' : 'discrete', driver: String(g.DriverVersion ?? ''), vramTotal, vramUsed: null, utilization: null, temperature: null,
        backends: vendor === 'AMD' && r.rocm ? ['ROCm'] : vendor === 'NVIDIA' && r.cuda ? ['CUDA'] : [], use: 'expected', note: '',
      }];
    });
    const gpus = [...nvidia, ...others].map((g) => ({ ...g, backends: r.vulkan ? [...g.backends, 'Vulkan' as const] : g.backends }));

    const parts = asList<any>(r.parts); const disks = asList<any>(r.disks);
    const kind = (letter: string, type: number): DriveInfo['kind'] => {
      if (type === 2) return 'Removable';
      const number = parts.find((p) => String(p.Letter).toUpperCase() === letter)?.DiskNumber; const d = disks.find((x) => number !== undefined && String(x.DeviceId) === String(number));
      return !d ? 'Unknown' : /nvme/i.test(d.Bus) ? 'NVMe SSD' : /ssd/i.test(d.Media) ? 'SSD' : /hdd/i.test(d.Media) ? 'Hard disk' : 'Unknown';
    };
    let drives = asList<any>(r.volumes).map((v) => { const name = String(v.DeviceID); return { name, mount: `${name}\\`, total: Number(v.Size), free: Number(v.FreeSpace), kind: kind(name[0].toUpperCase(), Number(v.DriveType)) }; });
    // Without PowerShell the drives can still be measured, only their type stays unknown.
    if (!drives.length) drives = 'CDEFGH'.split('').flatMap((l) => { const s = io.space(`${l}:\\`); return s ? [{ name: `${l}:`, mount: `${l}:\\`, ...s, kind: 'Unknown' as const }] : []; });

    const sticks = asList<any>(r.ram); const speeds = sticks.map((s) => Number(s.ConfiguredClockSpeed)).filter((n) => n > 0); const build = Number(r.os?.BuildNumber ?? io.release.split('.')[2]) || 0;
    return {
      os: { platform: 'win32', name: String(r.os?.Caption ?? io.osVersion).replace(/^Microsoft /, ''), version: String(r.os?.Version ?? io.release), arch: io.arch, support: build >= 22000 && io.arch === 'x64' ? 'tested' : 'untested' },
      cpu: { name: cpuName, vendor: cpuVendor(`${cpuName} ${cpus[0]?.Manufacturer ?? ''}`), arch: io.arch, cores: sum(cpus, 'NumberOfCores') || io.cpus().length, threads: sum(cpus, 'NumberOfLogicalProcessors') || io.cpus().length, features: asList<string>(r.features) },
      gpus, ram: { total: io.totalmem(), free: io.freemem(), speed: speeds.length ? Math.min(...speeds) : 0, modules: sticks.length, type: MEMORY[Number(sticks[0]?.SMBIOSMemoryType)] ?? '' }, drives, unified: false,
    };
  },
};
