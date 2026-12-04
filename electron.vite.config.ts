import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'electron-vite';

const alias = { '@shared': resolve('src/shared') };
/** Writes down which packages end up in the program, so scripts/notices.mjs can collect exactly their licenses. */
const used = (part: string) => ({
  name: 'used-packages',
  generateBundle(this: { getModuleIds(): IterableIterator<string> }) {
    const found = new Set<string>(); for (const id of this.getModuleIds()) { const m = /^.*\/node_modules\/(?:@[^/]+\/)?[^/]+/.exec(id.replace(/\\/g, '/').replace(/^\0/, '')); if (m) found.add(m[0]); }
    mkdirSync('node_modules/.cache/hearth', { recursive: true }); writeFileSync(`node_modules/.cache/hearth/${part}.json`, JSON.stringify([...found]));
  },
});
export default defineConfig({
  main: { resolve: { alias }, plugins: [used('main')], build: { rollupOptions: { input: { index: resolve('src/main/index.ts') } } } },
  // A sandboxed preload must be CommonJS.
  preload: { resolve: { alias }, plugins: [used('preload')], build: { rollupOptions: { input: { index: resolve('src/preload/index.ts') }, output: { format: 'cjs', entryFileNames: '[name].cjs' } } } },
  renderer: { root: 'src/renderer', resolve: { alias }, plugins: [react(), used('renderer')], build: { rollupOptions: { input: resolve('src/renderer/index.html') } } },
});
