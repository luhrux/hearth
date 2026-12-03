import type { CatalogModel } from '@shared/types';

/** Models that were tested with tests/bench/model-bench.mjs on an RTX 3060 12 GB with 32 GB of memory. */
export const CATALOG: CatalogModel[] = [
  { name: 'qwen3.6:35b-a3b-coding', label: 'Qwen3.6 35B Coding', sizeGb: 22.6, recommended: true, description: 'Finished the test tasks fastest. Uses the graphics card and about 13 GB of normal memory.' },
  { name: 'qwen3.5:9b', label: 'Qwen3.5 9B', sizeGb: 6.6, recommended: false, description: 'Fits completely on the graphics card and leaves memory free. Solved the same test tasks, but needed up to three times as long.' },
];
