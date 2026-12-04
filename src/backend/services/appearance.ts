import fs from 'node:fs';
import path from 'node:path';
import { cleanAppearance, defaultAppearance, newId, type Appearance, type Asset } from '@shared/appearance';

const FONT = 5 * 1048576; const IMAGE = 15 * 1048576;
/** The first bytes decide what a file is, never its name. */
export function assetType(head: Buffer): { kind: Asset['kind']; ext: string; mime: string } | null {
  const a = head.subarray(0, 4).toString('latin1'); const hex = head.subarray(0, 4).toString('hex');
  if (a === 'wOF2') return { kind: 'font', ext: 'woff2', mime: 'font/woff2' }; if (a === 'wOFF') return { kind: 'font', ext: 'woff', mime: 'font/woff' }; if (a === 'OTTO') return { kind: 'font', ext: 'otf', mime: 'font/otf' }; if (hex === '00010000' || a === 'true') return { kind: 'font', ext: 'ttf', mime: 'font/ttf' };
  if (hex === '89504e47') return { kind: 'image', ext: 'png', mime: 'image/png' }; if (hex.startsWith('ffd8ff')) return { kind: 'image', ext: 'jpg', mime: 'image/jpeg' }; if (a === 'RIFF' && head.subarray(8, 12).toString('latin1') === 'WEBP') return { kind: 'image', ext: 'webp', mime: 'image/webp' };
  return null;
}

/** Keeps the look in one readable file next to the conversations, so it survives updates and can be copied to another computer. */
export class AppearanceStore {
  private file: string; private dir: string; private current: Appearance;
  constructor(dataDir: string) {
    this.file = path.join(dataDir, 'appearance.json'); this.dir = path.join(dataDir, 'appearance'); this.current = defaultAppearance();
    if (!fs.existsSync(this.file)) return;
    try { this.current = cleanAppearance(JSON.parse(fs.readFileSync(this.file, 'utf8'))); } catch {
      // Never overwrite a file that cannot be read. The user may want to repair it.
      try { fs.copyFileSync(this.file, path.join(dataDir, `appearance.damaged-${Date.now()}.json`)); } catch { /* the default look is used */ }
    }
  }
  get() { return this.current; }
  save(next: unknown): Appearance {
    this.current = cleanAppearance(next); fs.mkdirSync(path.dirname(this.file), { recursive: true });
    // Written next to the old file first, so a crash cannot leave half a file.
    fs.writeFileSync(`${this.file}.tmp`, JSON.stringify(this.current, null, 2)); fs.renameSync(`${this.file}.tmp`, this.file); return this.current;
  }
  addAsset(source: string, kind: Asset['kind']): Asset {
    const st = fs.statSync(source); if (!st.isFile()) throw new Error('This is not a file.');
    const limit = kind === 'font' ? FONT : IMAGE; if (st.size > limit) throw new Error(`The file is larger than ${limit / 1048576} MB.`);
    const data = fs.readFileSync(source); const type = assetType(data); if (!type || type.kind !== kind) throw new Error(kind === 'font' ? 'Choose a font file (woff2, woff, ttf or otf).' : 'Choose a picture (png, jpg or webp).');
    const id = newId(); const asset: Asset = { id, kind, name: path.basename(source, path.extname(source)).replace(/["'\\;{}()<>]/g, '').slice(0, 60) || 'File', file: `${id}.${type.ext}` };
    fs.mkdirSync(this.dir, { recursive: true }); fs.writeFileSync(path.join(this.dir, asset.file), data); this.save({ ...this.current, assets: [...this.current.assets, asset] }); return asset;
  }
  removeAsset(id: string) {
    const a = this.current.assets.find((x) => x.id === id); if (!a) return this.current;
    fs.rmSync(path.join(this.dir, a.file), { force: true }); return this.save({ ...this.current, assets: this.current.assets.filter((x) => x.id !== id) });
  }
  /** The interface may not read files, so it gets pictures and fonts as data. */
  assetData(id: string): string {
    const a = this.current.assets.find((x) => x.id === id); if (!a) throw new Error('This file no longer exists.');
    const data = fs.readFileSync(path.join(this.dir, a.file)); const type = assetType(data); if (!type) throw new Error('This file is damaged.'); return `data:${type.mime};base64,${data.toString('base64')}`;
  }
}
