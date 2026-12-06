import fs from 'node:fs';
import path from 'node:path';
import type { GpuInfo, HardwareReport } from '@shared/platform';
import type { HardwareStatus, LoadedModel, Settings } from '@shared/types';
import { detect, report, runtimeGpus } from '../platform';
import { parseSmi, SMI_ARGS, type Detected } from '../platform/common';
import { realIo, type Io } from '../platform/io';

/** Reads the hardware once and keeps it, because asking Windows takes a few seconds. Nothing of this leaves the computer. */
export class HardwareService {
  private found: Promise<Detected> | null = null; private gone = 0;
  constructor(private settings: () => Settings, private logFile: string, private io: Io = realIo) {}

  async report(fresh = false): Promise<HardwareReport> {
    if (fresh) { this.found = null; this.gone = 0; }
    this.found ??= detect(this.io).catch((e) => { this.found = null; throw e; });
    const detected = await this.found; const s = this.settings(); let log = ''; try { log = fs.readFileSync(this.logFile, 'utf8'); } catch { /* the runtime has not started yet */ }
    return report({ detected, overrides: s.hardware, integrated: s.integratedGpu, seen: runtimeGpus(log), modelsDir: s.modelsDir, space: this.io.space });
  }
  /** Values that change all the time. nvidia-smi is cheap, so the app can ask every few seconds while somebody is looking. */
  async live(loaded: LoadedModel[]): Promise<HardwareStatus> {
    const gpus = await this.gpus(); return { ramTotal: this.io.totalmem(), ramFree: this.io.freemem(), gpus, loaded };
  }
  /** Free bytes on the drive with the models, or -1 when that is unknown. Works before the folder exists. */
  /** Size and free space of the drive that holds this folder. */
  space(dir: string): { total: number; free: number } | null { for (let d = path.resolve(dir); ; d = path.dirname(d)) { const s = this.io.space(d); if (s) return s; if (path.dirname(d) === d) return null; } }
  freeSpace(dir: string): number { for (let d = path.resolve(dir); ; d = path.dirname(d)) { const s = this.io.space(d); if (s) return s.free; if (path.dirname(d) === d) return -1; } }
  async gpus(): Promise<GpuInfo[]> {
    if (this.gone >= 2) return []; const g = parseSmi(await this.io.run('nvidia-smi', SMI_ARGS)); this.gone = g.length ? 0 : this.gone + 1; return g;
  }
}
