import { describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { picture } from '../../src/backend/documents/markdown';
import { readSlides } from '../../src/backend/documents/read';
import { toSlides } from '../../src/backend/documents/slides';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAADCAIAAAA2iEnWAAAAFElEQVR4nGP8z8DAwMDAxAADCBYAFAkBBYtWW/cAAAAASUVORK5CYII=', 'base64');

const MD = `# Garden plan
Spring 2026

## Why
- More **vegetables**
- Less work
  1. Raised beds
  2. Mulch

![beds](beds.png)

## Costs
| Item | Price |
|---|--:|
| Wood | 120 |
| Soil | 80 |

---
Questions? See [the site](https://example.com) or \`notes.txt\` <script>.
`;

describe('Presentations', () => {
  it('makes one slide per heading, with a title slide, pictures, tables and links', () => {
    const pics = new Map([['beds.png', picture(PNG)]]); const d = toSlides(MD, pics); expect(d.slides).toBe(4);
    const s = readSlides(d.bytes); expect(s[0]).toBe('Garden plan\nSpring 2026'); expect(s[1]).toContain('More vegetables'); expect(s[1]).toContain('Mulch'); expect(s[2]).toContain('Wood'); expect(s[2]).toContain('120'); expect(s[3]).toContain('<script>');
    const p = unzipSync(d.bytes); const x = (n: string) => strFromU8(p[n]);
    expect(Object.keys(p)).toEqual(expect.arrayContaining(['ppt/media/image1.png', 'ppt/theme/theme1.xml', 'ppt/slideLayouts/slideLayout1.xml', 'docProps/core.xml']));
    expect(x('ppt/slides/_rels/slide2.xml.rels')).toContain('../media/image1.png'); expect(x('ppt/slides/slide2.xml')).toContain('<a:buAutoNum'); expect(x('ppt/slides/slide3.xml')).toContain('<a:tbl>');
    expect(x('ppt/slides/_rels/slide4.xml.rels')).toContain('TargetMode="External"'); expect(x('ppt/slides/slide4.xml')).toContain('&lt;script&gt;'); expect(x('[Content_Types].xml')).toContain('/ppt/slides/slide4.xml');
    // Every part is well-formed: the number of opening and closing tags agree.
    for (const [n, b] of Object.entries(p)) if (/\.(xml|rels)$/.test(n)) { const t = strFromU8(b); expect((t.match(/<[a-zA-Z]/g) ?? []).length, n).toBe((t.match(/<\/[a-zA-Z]|\/>/g) ?? []).length); }
  });
  it('continues long slides instead of shrinking the text, and refuses an empty one', () => {
    const long = `## Notes\n${Array.from({ length: 40 }, (_, i) => `- Point ${i + 1} with quite a lot of words so that the slide fills up quickly`).join('\n')}`;
    const s = readSlides(toSlides(long, new Map()).bytes); expect(s.length).toBeGreaterThan(2); expect(s[1]).toMatch(/^Notes \(continued\)/); expect(s.join('\n')).toContain('Point 40');
    expect(() => toSlides('   ', new Map())).toThrow();
  });
});
