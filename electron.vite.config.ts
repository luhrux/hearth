import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'electron-vite';

const alias = { '@shared': resolve('src/shared') };
export default defineConfig({
  main: { resolve: { alias }, build: { rollupOptions: { input: { index: resolve('src/main/index.ts') } } } },
  // A sandboxed preload must be CommonJS.
  preload: { resolve: { alias }, build: { rollupOptions: { input: { index: resolve('src/preload/index.ts') }, output: { format: 'cjs', entryFileNames: '[name].cjs' } } } },
  renderer: { root: 'src/renderer', resolve: { alias }, plugins: [react()], build: { rollupOptions: { input: resolve('src/renderer/index.html') } } },
});
