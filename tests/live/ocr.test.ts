// Reads real text with the OCR of the system: Windows OCR, or Tesseract elsewhere.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { scannedPages } from '../../src/backend/documents/scan';
import { ocr } from '../../src/backend/services/ocr';
import { scannedPdf } from '../unit/helpers';

it('reads a screenshot, and the same screenshot as a scanned PDF', async () => {
  const png = fs.readFileSync('docs/images/work.png'); const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hearth-ocr-'));
  const scan = await scannedPages(scannedPdf([png]), 1, 10); expect(scan.total).toBe(1); fs.writeFileSync(path.join(dir, 'page.png'), scan.pages[0].png!);
  fs.writeFileSync(path.join(dir, 'bad.png'), 'not a picture');
  const t0 = Date.now(); const [a, b, bad] = await ocr(['docs/images/work.png', path.join(dir, 'page.png'), path.join(dir, 'bad.png')].map((f) => path.resolve(f)));
  console.log(`${Date.now() - t0} ms`, JSON.stringify([a, b, bad]).slice(0, 600));
  for (const x of [a, b]) { expect('text' in x && x.text).toMatch(/New conversation/); expect('text' in x && x.text).toMatch(/Projects/); }
  expect('error' in bad).toBe(true);
});
