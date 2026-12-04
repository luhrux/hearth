import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { activeTheme, cleanAppearance, cleanLayout, cleanTheme, contrast, contrastProblems, defaultAppearance, exportTheme, importTheme, onColor, paletteFrom, PANEL_SECTIONS, THEMES, WORKSPACES } from '../../src/shared/appearance';
import { AppearanceStore } from '../../src/backend/services/appearance';
import { tmp } from './helpers';

describe('themes', () => {
  test.each(THEMES)('$name is readable', (t) => { expect(contrastProblems(t.colors)).toEqual([]); expect(contrast(t.colors.accent, onColor(t.colors.accent))).toBeGreaterThan(4.5); expect(cleanTheme({ ...t, id: 'x' }, { trusted: true })).toEqual({ ...t, id: 'x' }); });
  test('a palette from any accent color is readable', () => { for (const c of ['#ff0000', '#00ff88', '#2222ff', '#ffff00', '#808080', '#000000', '#ffffff']) for (const b of ['dark', 'light'] as const) expect(contrastProblems(paletteFrom(c, b))).toEqual([]); });
  test('the system setting decides between the two chosen themes', () => { const a = { ...defaultAppearance(), dark: 'slate', light: 'paper' }; expect([activeTheme(a, true).id, activeTheme(a, false).id, activeTheme({ ...a, mode: 'dark' }, false).id]).toEqual(['slate', 'paper', 'slate']); });
  test('export and import keep the look but give it a new identity', () => {
    const mine = cleanTheme({ ...THEMES[2], id: 'mine', name: 'Mine', radius: 3, css: '.x{color:red}', cssOn: true }, { trusted: true }); const r = importTheme(JSON.stringify(exportTheme(mine, WORKSPACES[2].layout)));
    expect(r.theme).toMatchObject({ name: 'Mine', radius: 3, colors: mine.colors, css: '.x{color:red}', cssOn: false }); expect(r.theme.id).not.toBe('mine'); expect(r.layout).toEqual(WORKSPACES[2].layout);
  });
  test('hostile theme files are cleaned', () => {
    const { theme: t } = importTheme(JSON.stringify({ hearthTheme: 1, theme: { id: 'hearth-dark', name: '<img src=x>', font: 'x"; } body { display:none', radius: 1e9, fontSize: 'big', colors: { bg: 'url(http://x)', text: '#FFFFFF' }, wallpaper: { asset: '../../secret' }, cssOn: true, css: 'a{}' } }));
    expect(t.id).not.toBe('hearth-dark'); expect(t.name).not.toContain('<'); expect(t.font).not.toMatch(/["{};]/); expect(t.radius).toBe(20); expect(t.fontSize).toBe(14); expect(t.colors.bg).toBe(THEMES[0].colors.bg); expect(t.colors.text).toBe('#ffffff'); expect(t.wallpaper.asset).toBe(''); expect(t.cssOn).toBe(false);
  });
  test('other files and newer versions are refused', () => { expect(() => importTheme('{"a":1}')).toThrow('not a Hearth theme'); expect(() => importTheme('nope')).toThrow('not a Hearth theme'); expect(() => importTheme('{"hearthTheme":99,"theme":{}}')).toThrow('newer'); });
});

describe('layouts', () => {
  test.each(WORKSPACES)('$name is a valid layout', (w) => expect(cleanLayout(w.layout)).toEqual(w.layout));
  test('parts added by a newer version appear at their place, unknown ones disappear', () => { const l = cleanLayout({ panel: { order: ['context', 'files', 'removed-part'], hidden: ['files', 'removed-part'], width: 99999, side: 'left' } }); expect(l.panel.order.sort()).toEqual(Object.keys(PANEL_SECTIONS).sort()); expect(l.panel).toMatchObject({ width: 720, side: 'left' }); expect(l.panel.hidden).toContain('files'); expect(l.panel.hidden).not.toContain('removed-part'); });
  test('nonsense becomes the default', () => expect(cleanAppearance({ themes: 'x', layout: 7, mode: 3, dark: 'gone' })).toEqual({ ...defaultAppearance(), workspace: 'custom' }));
});

describe('the file', () => {
  test('survives a restart, and a file without a version is upgraded', () => {
    const dir = tmp(); const s = new AppearanceStore(dir); const a = structuredClone(s.get()); a.themes.push({ ...THEMES[0], id: 'mine', name: 'Mine' }); a.dark = 'mine'; a.layout.sidebar.width = 300; s.save(a);
    expect(new AppearanceStore(dir).get()).toEqual(a); fs.writeFileSync(path.join(dir, 'appearance.json'), JSON.stringify({ ...a, version: undefined })); expect(new AppearanceStore(dir).get()).toEqual(a);
  });
  test('a damaged file is kept for repair', () => { const dir = tmp(); fs.writeFileSync(path.join(dir, 'appearance.json'), '{"mode": "da'); const s = new AppearanceStore(dir); expect(s.get()).toEqual(defaultAppearance()); s.save(s.get()); expect(fs.readdirSync(dir).some((f) => f.startsWith('appearance.damaged'))).toBe(true); });
  test('only real pictures and fonts are accepted', () => {
    const dir = tmp(); const s = new AppearanceStore(dir); const png = path.join(dir, 'photo.txt'); fs.writeFileSync(png, Buffer.from('89504e470d0a1a0a00', 'hex')); const a = s.addAsset(png, 'image'); expect(a.file).toMatch(/\.png$/); expect(s.assetData(a.id)).toMatch(/^data:image\/png;base64,/);
    fs.writeFileSync(path.join(dir, 'evil.png'), '<svg onload=alert(1)>'); expect(() => s.addAsset(path.join(dir, 'evil.png'), 'image')).toThrow('picture'); expect(() => s.addAsset(png, 'font')).toThrow('font'); s.removeAsset(a.id); expect(() => s.assetData(a.id)).toThrow(); expect(() => s.assetData('../hearth.db')).toThrow();
  });
});
