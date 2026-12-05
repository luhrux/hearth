// Writes sample Office files with Hearth's own code, so CI can check them with Microsoft's validator and LibreOffice.
import fs from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import { toExcel } from '../../src/backend/documents/excel';
import { picture } from '../../src/backend/documents/markdown';
import { toSlides } from '../../src/backend/documents/slides';
import { toWord } from '../../src/backend/documents/word';

const OUT = path.resolve('logs/office');
const MD = `# Garden plan 2026
What we grow, what it costs, and when we start.

## Why we do it
- More **fresh vegetables** for the kitchen
- Less work after the first year
  1. Raised beds of larch wood
  2. Mulch against weeds
- Children learn where food comes from

## The beds
![Beds](p.png)
- Four beds, 1.2 × 3 m
- South side of the house, [see the map](https://example.com)

## Costs
| Item | Count | Price |
|---|--:|--:|
| Wood | 12 | 120 € |
| Soil | 4 m³ | 80 € |
| Seeds | 20 | 45 € |

## A picture only
![](p.png)

## A long list
${Array.from({ length: 24 }, (_, i) => `- Step ${i + 1}: something that has to be done in the garden before the summer`).join('\n')}

---
> Plant in May, harvest from July.

\`\`\`
water: every 2 days
\`\`\`

Questions? See [the site](https://example.com).`;

it('writes sample files', () => {
  fs.mkdirSync(OUT, { recursive: true }); const pics = new Map([['p.png', picture(fs.readFileSync('docs/images/work.png'))]]);
  const slides = toSlides(MD, pics); expect(slides.slides).toBeGreaterThan(7);
  fs.writeFileSync(path.join(OUT, 'sample.pptx'), slides.bytes);
  fs.writeFileSync(path.join(OUT, 'sample.docx'), toWord(MD, pics));
  fs.writeFileSync(path.join(OUT, 'sample.xlsx'), toExcel([{ name: 'Costs', rows: [['Item', 'Price'], ['Wood', 120], ['Soil', 80], ['Total', '=SUM(B2:B3)']] }]));
});
