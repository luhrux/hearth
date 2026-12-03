// Draws the app icon with the Playwright browser and packs it as an .ico file. Run: node build-resources/make-icon.mjs
import fs from 'node:fs';
import { chromium } from 'playwright';
process.env.PLAYWRIGHT_BROWSERS_PATH ??= 'runtime/browsers';
const svg = (s) => `<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="#232120"/><path d="M7 26V15.500C7 10.300 11 6.200 16 6.200s9 4.100 9 9.300V26h-4v-10.200a5 5 0 0 0-10 0V26z" fill="#ece8e3"/><path d="M16 26c-2.300 0-3.800-1.500-3.800-3.500 0-2.600 2.700-3.400 2.800-6.500 2.500 1.200 4.700 3.600 4.700 6.300C19.700 24.400 18.300 26 16 26z" fill="#e8834a"/></svg>`;
const b = await chromium.launch(); const sizes = [16, 24, 32, 48, 64, 128, 256]; const png = [];
for (const s of sizes) { const p = await b.newPage({ viewport: { width: s, height: s } }); await p.setContent(`<style>body{margin:0}svg{display:block}</style>${svg(s)}`); png.push(await p.screenshot({ omitBackground: true })); await p.close(); }
await b.close();
const head = Buffer.alloc(6 + 16 * sizes.length); head.writeUInt16LE(1, 2); head.writeUInt16LE(sizes.length, 4); let off = head.length;
sizes.forEach((s, i) => { const o = 6 + 16 * i; head[o] = s % 256; head[o + 1] = s % 256; head.writeUInt16LE(1, o + 4); head.writeUInt16LE(32, o + 6); head.writeUInt32LE(png[i].length, o + 8); head.writeUInt32LE(off, o + 12); off += png[i].length; });
fs.writeFileSync('build-resources/icon.ico', Buffer.concat([head, ...png])); fs.writeFileSync('build-resources/icon.png', png.at(-1));
