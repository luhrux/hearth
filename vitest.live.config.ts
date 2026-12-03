import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';
// Runs the real agent against the real local model. Slow on purpose.
export default defineConfig({ resolve: { alias: { '@shared': resolve('src/shared') } }, test: { include: ['tests/live/**/*.test.ts'], testTimeout: 1800000, hookTimeout: 120000, fileParallelism: false } });
