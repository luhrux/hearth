// Writes THIRD_PARTY_NOTICES.txt with the licenses of everything that is shipped inside Hearth. Run "npm run build" first, which records the packages.
// Usage: node scripts/notices.mjs [--check]
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..'); const cache = path.join(root, 'node_modules/.cache/hearth'); const out = path.join(root, 'THIRD_PARTY_NOTICES.txt');
const dirs = new Set([path.join(root, 'node_modules/playwright-core')]);
for (const p of ['main', 'preload', 'renderer']) { const f = path.join(cache, `${p}.json`); if (!fs.existsSync(f)) throw new Error('Run "npm run build" first.'); for (const d of JSON.parse(fs.readFileSync(f, 'utf8'))) dirs.add(path.normalize(d)); }

const ALLOWED = /^(MIT|ISC|0BSD|BSD-2-Clause|BSD-3-Clause|Apache-2\.0|OFL-1\.1|BlueOak-1\.0\.0|Unlicense|CC0-1\.0)$/;
const found = new Map(); const problems = [];
for (const d of dirs) {
  const p = JSON.parse(fs.readFileSync(path.join(d, 'package.json'), 'utf8')); const license = typeof p.license === 'string' ? p.license : p.license?.type ?? ''; const names = fs.readdirSync(d).filter((f) => /^(licen[cs]e|copying|notice)/i.test(f) && fs.statSync(path.join(d, f)).isFile()).sort();
  if (!license.replace(/[()]/g, '').split(' OR ').some((l) => ALLOWED.test(l))) problems.push(`${p.name}: ${license || 'no license'}`);
  const author = typeof p.author === 'string' ? p.author : p.author?.name ?? ''; const text = names.map((f) => fs.readFileSync(path.join(d, f), 'utf8').replace(/\r\n/g, '\n').replace(/[ \t]+$/gm, '').trim()).join('\n\n') || `The package holds no license file. It is published under ${license}${author ? ` by ${author.replace(/\s*<[^>]*>/, '')}` : ''}.`;
  found.set(`${p.name} ${p.version}`, { license, text });
}
if (problems.length) { console.error(`These licenses have to be looked at by a person:\n${problems.join('\n')}`); process.exit(1); }

// The same text is printed once, with all packages it belongs to.
const groups = new Map(); for (const [name, { license, text }] of [...found].sort(([a], [b]) => (a < b ? -1 : 1))) { const g = groups.get(text) ?? { names: [], license }; g.names.push(`${name} (${license})`); groups.set(text, g); }
const line = '='.repeat(78);
const body = `Hearth contains the following software and fonts of other people.

Electron and Chromium come with their own files, LICENSE.electron.txt and LICENSES.chromium.html, in the folder of the program.
unpdf contains PDF.js by Mozilla, which is under the Apache License 2.0. Playwright lists its own parts in ThirdPartyNotices.txt in its folder.
Ollama, the models and the browser of Playwright are not part of Hearth. They are downloaded from their makers when you ask for them, and have their own licenses.

${[...groups].map(([text, g]) => `${line}\n${g.names.join('\n')}\n${line}\n\n${text}\n`).join('\n')}`;
if (process.argv.includes('--check')) { if (!fs.existsSync(out) || fs.readFileSync(out, 'utf8').replace(/\r\n/g, '\n') !== body) { console.error('THIRD_PARTY_NOTICES.txt is out of date. Run "npm run notices".'); process.exit(1); } console.log('THIRD_PARTY_NOTICES.txt is up to date.'); } else { fs.writeFileSync(out, body); console.log(`${found.size} packages, ${groups.size} different texts`); }
