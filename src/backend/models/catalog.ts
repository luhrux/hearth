import type { CatalogModel } from '@shared/platform';
import type { ModelDetails, ModelInfo } from '@shared/types';
import data from './catalog.json';

/** Made by scripts/update-catalog.mjs from the official Ollama registry. How the ratings came about is in docs/MODELS.md. */
export const CATALOG = data.models as CatalogModel[];
export const CATALOG_DATE = data.updated;

/** "35.1B" as Ollama writes it. */
export const count = (s: string) => { const m = /([\d.]+)\s*([KMBT]?)/i.exec(s); return m ? Number(m[1]) * ({ K: 1e3, M: 1e6, B: 1e9, T: 1e12 }[m[2].toUpperCase()] ?? 1) : 0; };

/** Any other model the user installed. Its memory need is calculated from its own description, and it has no rating until it is tested. */
export function describeInstalled(m: ModelInfo, d: ModelDetails): CatalogModel {
  const base = CATALOG.find((c) => c.digest && m.digest && c.digest.replace('sha256:', '') === m.digest); if (base) return { ...base, name: m.name, label: m.name };
  const parameters = count(d.parameterSize || m.parameterSize);
  return {
    name: m.name, label: m.name, maker: '', about: 'Not in Hearth\'s catalog. Run a benchmark to find out how good it is here.', rating: { general: 0, reasoning: 0, coding: 0, agent: 0 }, capabilities: d.capabilities.filter((c) => ['tools', 'vision', 'thinking'].includes(c)),
    quantization: d.quantization || m.quantization, size: m.size, projector: 0, digest: m.digest, architecture: d.architecture, parameters, layers: d.layers, contextLength: d.contextLength, experts: d.experts, expertsUsed: d.expertsUsed,
    cachePerToken: d.cachePerToken, expertShare: d.experts ? 0.9 : 0, lookupShare: d.experts ? 0.01 : 0.05,
  };
}
