import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';
export default defineConfig({ resolve: { alias: { '@shared': resolve('src/shared') } }, test: { include: ['tests/app/ui.test.ts'], testTimeout: 90000, hookTimeout: 90000, fileParallelism: false } });
