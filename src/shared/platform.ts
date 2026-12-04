// Types for hardware detection, model recommendations and benchmarks.

export type GpuVendor = 'NVIDIA' | 'AMD' | 'Intel' | 'Apple' | 'Other';
export type GpuBackend = 'CUDA' | 'ROCm' | 'Vulkan' | 'Metal';
export interface CpuInfo { name: string; vendor: 'AMD' | 'Intel' | 'Apple' | 'Qualcomm' | 'ARM' | 'Other'; arch: string; cores: number; threads: number; features: string[] }
export interface GpuInfo {
  name: string; vendor: GpuVendor; kind: 'discrete' | 'integrated'; driver: string;
  /** Bytes. Integrated graphics report only the part that is reserved for them. */
  vramTotal: number; vramUsed: number | null; utilization: number | null; temperature: number | null;
  /** Interfaces the installed driver offers. This alone does not prove that a model can run on the card. */
  backends: GpuBackend[];
  /** confirmed: the AI runtime reported that it uses this card. expected: it should work, but was not seen yet. no: it will not be used. */
  use: 'confirmed' | 'expected' | 'no'; note: string;
}
export interface RamInfo { total: number; free: number; speed: number; modules: number; type: string }
export interface DriveInfo { name: string; total: number; free: number; kind: 'NVMe SSD' | 'SSD' | 'Hard disk' | 'Removable' | 'Unknown' }
export interface OsInfo { platform: string; name: string; version: string; arch: string; support: 'tested' | 'untested' }
export interface HardwareOverrides { gpuMemoryGb: number; ramGb: number; cpuOnly: boolean }
export interface HardwareReport {
  os: OsInfo; cpu: CpuInfo; gpus: GpuInfo[]; ram: RamInfo; drives: DriveInfo[];
  /** Free space is -1 when it is unknown, for example on a network folder. */
  models: { folder: string; drive: string; free: number; kind: DriveInfo['kind'] };
  /** What Hearth plans with, after keeping some memory for the rest of the computer and applying the user's corrections. */
  budget: { gpu: number; ram: number; reservedGpu: number; reservedRam: number; unified: boolean; overridden: boolean };
  /** True when the runtime has started and reported its graphics cards. */
  runtimeSeen: boolean; notes: string[]; checkedAt: number;
}

export const CATEGORIES = ['general', 'reasoning', 'coding', 'agent', 'fast', 'long', 'vision', 'light'] as const;
export type Category = (typeof CATEGORIES)[number];
export const SKILLS = ['general', 'reasoning', 'coding', 'agent'] as const;
export type RatedSkill = (typeof SKILLS)[number];
export interface CatalogModel {
  name: string; label: string; maker: string; about: string; rating: Record<RatedSkill, number>; capabilities: string[]; quantization: string;
  size: number; projector: number; digest: string; architecture: string; parameters: number; layers: number; contextLength: number;
  experts: number; expertsUsed: number; cachePerToken: number; expertShare: number; lookupShare: number;
}
export type Placement = 'gpu' | 'split' | 'cpu' | 'none';
export interface Estimate {
  placement: Placement; contextLength: number; gpuBytes: number; ramBytes: number; needBytes: number; gpuPercent: number;
  /** Tokens per second. Null when the model does not fit. */
  speed: { low: number; high: number } | null; speedSource: 'measured' | 'estimated'; diskOk: boolean;
}
export interface ModelReport {
  model: CatalogModel; installed: boolean; inCatalog: boolean; updateAvailable: boolean; estimate: Estimate;
  /** Largest context that fits without moving more of the model off the graphics card. */
  bestContext: number; scores: Partial<Record<Category, number>>; quality: Record<RatedSkill, number>; qualitySource: 'rating' | 'rating and tests' | 'tests';
  verdict: 'great' | 'good' | 'slow' | 'no'; summary: string; labels: Category[]; warnings: string[]; benchmark: BenchmarkResult | null;
}
export interface Pick { category: Category; model: string; reasons: string[]; runnerUp: string | null }
export interface Recommendations { picks: Pick[]; best: string | null; models: ModelReport[]; contextLength: number; tuned: number; catalogDate: string; notes: string[] }

export const BENCH_PARTS = ['speed', 'context', 'instructions', 'reasoning', 'coding', 'tools'] as const;
export type BenchPart = (typeof BENCH_PARTS)[number];
export interface BenchCheck { part: BenchPart; name: string; ok: boolean; detail: string; ms: number }
export interface BenchmarkResult {
  id: string; model: string; digest: string; hardware: string; contextLength: number; createdAt: number; durationMs: number; complete: boolean;
  loadMs: number; firstTokenMs: number; tokensPerSecond: number; promptTokensPerSecond: number; gpuPercent: number; modelBytes: number; vramBytes: number; ramBytes: number;
  peakCpu: number; peakGpu: number | null; peakVram: number | null; peakRam: number; contextTested: number;
  /** Share of checks passed per part, 0 to 100. */
  scores: Partial<Record<BenchPart, number>>; checks: BenchCheck[]; errors: string[];
}
