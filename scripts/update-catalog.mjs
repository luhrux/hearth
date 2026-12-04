// Builds src/backend/models/catalog.json from the official Ollama registry.
// Sizes, context length, expert layers and cache size are read from the model files themselves. Only the file headers are downloaded.
// The ratings below are the judgement of this project (0 to 100) and are replaced by measurements on the user's computer when there are any.
// Usage: node scripts/update-catalog.mjs [model...]
import fs from 'node:fs';
import path from 'node:path';

const OUT = path.resolve(import.meta.dirname, '../src/backend/models/catalog.json');
// rate: general, reasoning, coding, agent. Newer and larger models of a family rate higher. Sources are listed in docs/MODELS.md.
const LIST = [
  { name: 'qwen3.8:27b', label: 'Qwen3.8 27B', maker: 'Alibaba', rate: [91, 93, 93, 92], about: 'The strongest model here that still fits on one large graphics card.' },
  { name: 'qwen3.6:27b', label: 'Qwen3.6 27B', maker: 'Alibaba', rate: [86, 87, 87, 86], about: 'A strong all-round model from the generation before Qwen3.8.' },
  { name: 'qwen3.6:35b-a3b', label: 'Qwen3.6 35B A3B', maker: 'Alibaba', rate: [83, 84, 82, 83], about: 'Large but quick, because it only uses a small part of itself for each word.' },
  { name: 'qwen3.6:35b-a3b-coding', label: 'Qwen3.6 35B A3B Coding', maker: 'Alibaba', rate: [80, 82, 86, 86], about: 'The same quick model, tuned for writing software.' },
  { name: 'qwen3.5:122b', label: 'Qwen3.5 122B A10B', maker: 'Alibaba', rate: [87, 87, 86, 86], about: 'For computers with very much memory.' },
  { name: 'qwen3.5:9b', label: 'Qwen3.5 9B', maker: 'Alibaba', rate: [73, 73, 72, 74], about: 'A good balance of quality and size for a common graphics card.' },
  { name: 'qwen3.5:4b', label: 'Qwen3.5 4B', maker: 'Alibaba', rate: [62, 61, 59, 62], about: 'Small, but can still use tools and understand images.' },
  { name: 'qwen3.5:2b', label: 'Qwen3.5 2B', maker: 'Alibaba', rate: [48, 45, 42, 45], about: 'For simple questions on modest computers.' },
  { name: 'qwen3.5:0.8b', label: 'Qwen3.5 0.8B', maker: 'Alibaba', rate: [32, 28, 25, 26], about: 'Runs almost anywhere. Expect mistakes.' },
  { name: 'gemma4:31b', label: 'Gemma 4 31B', maker: 'Google', rate: [84, 82, 79, 77], about: 'Strong general model with good language quality.' },
  { name: 'gemma4:26b', label: 'Gemma 4 26B A4B', maker: 'Google', rate: [79, 77, 74, 72], about: 'Quick for its size, because it only uses a small part of itself for each word.' },
  { name: 'gemma4:12b', label: 'Gemma 4 12B', maker: 'Google', rate: [75, 73, 69, 68], about: 'Good general quality at medium size.' },
  { name: 'gemma4:e4b', label: 'Gemma 4 E4B', maker: 'Google', rate: [64, 60, 55, 56], about: 'Made for laptops. Understands images.' },
  { name: 'gemma4:e2b', label: 'Gemma 4 E2B', maker: 'Google', rate: [52, 47, 42, 44], about: 'Made for small devices.' },
  { name: 'gpt-oss:120b', label: 'gpt-oss 120B', maker: 'OpenAI', rate: [85, 88, 84, 84], about: 'Strong at reasoning. Needs a lot of memory.' },
  { name: 'gpt-oss:20b', label: 'gpt-oss 20B', maker: 'OpenAI', rate: [72, 77, 71, 71], about: 'Quick reasoning model that fits well on 16 GB cards.' },
  { name: 'glm-4.7-flash:q4_K_M', label: 'GLM 4.7 Flash', maker: 'Z.ai', rate: [77, 78, 79, 79], about: 'Quick model for coding and using tools.' },
  { name: 'qwen3-coder-next:q4_K_M', label: 'Qwen3 Coder Next', maker: 'Alibaba', rate: [78, 78, 86, 85], about: 'Large coding model that uses a small part of itself for each word.' },
  { name: 'devstral-small-2:24b', label: 'Devstral Small 2 24B', maker: 'Mistral AI', rate: [72, 70, 79, 80], about: 'Made for exploring and changing code with tools.' },
  { name: 'ministral-3:14b', label: 'Ministral 3 14B', maker: 'Mistral AI', rate: [70, 67, 66, 68], about: 'European model with good language support.' },
  { name: 'ministral-3:8b', label: 'Ministral 3 8B', maker: 'Mistral AI', rate: [63, 60, 59, 63], about: 'Small model that can use tools and understand images.' },
  { name: 'ministral-3:3b', label: 'Ministral 3 3B', maker: 'Mistral AI', rate: [51, 46, 44, 48], about: 'Very small model that can use tools.' },
  { name: 'nemotron-3-super:120b', label: 'Nemotron 3 Super 120B', maker: 'NVIDIA', rate: [84, 86, 83, 85], about: 'For workstations with very much memory.' },
  { name: 'granite4:3b', label: 'Granite 4 3B', maker: 'IBM', rate: [47, 41, 41, 47], about: 'Small model that follows instructions and calls tools.' },
  { name: 'lfm2.5-thinking:1.2b', label: 'LFM2.5 1.2B Thinking', maker: 'Liquid AI', rate: [38, 40, 28, 32], about: 'Tiny model that thinks before it answers.' },
];

const get = async (url, headers = {}) => { const r = await fetch(url, { headers: { 'user-agent': 'hearth-catalog', ...headers } }); if (!r.ok) throw new Error(`${r.status} for ${url}`); return r; };

/** Reads a GGUF header from the start of a file and asks for more bytes when needed. */
async function readGguf(url) {
  const STEP = 6 * 1024 * 1024; let buf = Buffer.alloc(0); let pos = 0;
  const need = async (n) => { while (pos + n > buf.length) { const r = await get(url, { range: `bytes=${buf.length}-${buf.length + STEP - 1}` }); if (r.status !== 206) throw new Error('The server does not send parts of files.'); buf = Buffer.concat([buf, Buffer.from(await r.arrayBuffer())]); } };
  const u32 = async () => { await need(4); const v = buf.readUInt32LE(pos); pos += 4; return v; };
  const u64 = async () => { await need(8); const v = Number(buf.readBigUInt64LE(pos)); pos += 8; return v; };
  const str = async () => { const n = await u64(); await need(n); const v = buf.toString('utf8', pos, pos + n); pos += n; return v; };
  const SIZE = { 0: 1, 1: 1, 2: 2, 3: 2, 4: 4, 5: 4, 6: 4, 7: 1, 10: 8, 11: 8, 12: 8 };
  const scalar = async (t) => {
    if (t === 8) return str();
    const n = SIZE[t]; if (!n) throw new Error(`Unknown type ${t}`); await need(n); const at = pos; pos += n;
    return { 0: () => buf.readUInt8(at), 1: () => buf.readInt8(at), 2: () => buf.readUInt16LE(at), 3: () => buf.readInt16LE(at), 4: () => buf.readUInt32LE(at), 5: () => buf.readInt32LE(at), 6: () => buf.readFloatLE(at), 7: () => !!buf.readUInt8(at), 10: () => Number(buf.readBigUInt64LE(at)), 11: () => Number(buf.readBigInt64LE(at)), 12: () => buf.readDoubleLE(at) }[t]();
  };
  if ((await u32()) !== 0x46554747) throw new Error('Not a GGUF file.');
  await u32(); const tensors = await u64(); const pairs = await u64(); const meta = {};
  for (let i = 0; i < pairs; i++) {
    const key = await str(); const type = await u32();
    if (type !== 9) { meta[key] = await scalar(type); continue; }
    const of = await u32(); const n = await u64(); const keep = n <= 512; const list = [];
    for (let k = 0; k < n; k++) { const v = await scalar(of); if (keep) list.push(v); }
    if (keep) meta[key] = list;
  }
  const infos = [];
  for (let i = 0; i < tensors; i++) { const name = await str(); const dims = await u32(); let count = 1; for (let d = 0; d < dims; d++) count *= await u64(); await u32(); infos.push({ name, count, offset: await u64() }); }
  return { meta, infos };
}

function facts({ meta, infos }, size) {
  const arch = meta['general.architecture']; const m = (k) => meta[`${arch}.${k}`]; const max = (v) => (Array.isArray(v) ? Math.max(...v) : v);
  const sorted = [...infos].sort((a, b) => a.offset - b.offset); let expert = 0; let total = 0; let extra = 0;
  sorted.forEach((t, i) => {
    const bytes = i + 1 < sorted.length ? sorted[i + 1].offset - t.offset : 0; total += bytes;
    if (/_exps\./.test(t.name)) expert += bytes;
    // Tables that are only looked up, so they do not slow down an answer.
    if (/^(token_embd|per_layer_token_embd)\./.test(t.name)) extra += bytes;
  });
  const params = infos.reduce((n, t) => n + t.count, 0); const layers = m('block_count'); const heads = max(m('attention.head_count')) || 1; const kv = m('attention.head_count_kv');
  const keyLen = m('attention.key_length') ?? m('embedding_length') / heads; const valLen = m('attention.value_length') ?? keyLen;
  // Cached values per token of context. Layers with a sliding window or a recurrent state stop growing early, so they hardly count.
  const mla = m('attention.kv_lora_rank') || m('attention.key_length_mla'); // compressed cache, as in GLM and DeepSeek
  const kvOf = (i) => (mla ? 1 : Array.isArray(kv) ? kv[i] ?? 0 : kv ?? heads); const every = m('full_attention_interval'); const window = m('attention.sliding_window'); const pattern = m('attention.sliding_window_pattern');
  let perToken = 0;
  for (let i = 0; i < layers; i++) {
    const grows = every ? (i + 1) % every === 0 : Array.isArray(pattern) ? !pattern[i] : window && pattern > 1 ? (i + 1) % pattern === 0 : true;
    if (grows) perToken += kvOf(i) * (mla ? keyLen + (m('rope.dimension_count') ?? 64) : keyLen + valLen);
  }
  const experts = m('expert_count') ?? 0; const used = m('expert_used_count') ?? 0;
  return {
    vision: infos.some((t) => /^(v|mm)./.test(t.name)), architecture: arch, parameters: params, layers, contextLength: m('context_length'), experts, expertsUsed: used,
    cachePerToken: Math.round(perToken), expertShare: total ? +(expert / total).toFixed(4) : 0, lookupShare: total && size > total * 0.5 ? +(extra / total).toFixed(4) : 0,
  };
}

async function build(e) {
  const [repo, tag] = e.name.split(':'); const base = `https://registry.ollama.ai/v2/library/${repo}`;
  const manifest = await (await get(`${base}/manifests/${tag}`, { accept: 'application/vnd.docker.distribution.manifest.v2+json' })).json();
  const layer = (k) => manifest.layers.find((l) => l.mediaType.endsWith(`.${k}`)); const model = layer('model'); if (!model) throw new Error('no model file');
  const config = await (await get(`${base}/blobs/${manifest.config.digest}`)).json(); const f = facts(await readGguf(`${base}/blobs/${model.digest}`), model.size);
  const html = await (await get(`https://ollama.com/library/${repo}`)).text();
  const caps = new Set([...html.matchAll(/<span[^>]*>\s*(tools|vision|thinking)\s*<\/span>/g)].map((m) => m[1])); if (!layer('projector') && !f.vision) caps.delete('vision');
  delete f.vision;
  return { ...{ name: e.name, label: e.label, maker: e.maker, about: e.about }, rating: { general: e.rate[0], reasoning: e.rate[1], coding: e.rate[2], agent: e.rate[3] }, capabilities: [...caps].sort(), quantization: config.file_type, size: manifest.layers.reduce((n, l) => n + l.size, 0), projector: layer('projector')?.size ?? 0, digest: model.digest.slice(7, 19), ...f };
}

const only = process.argv.slice(2); const old = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')).models : []; const models = [];
for (const e of LIST) {
  const before = old.find((x) => x.name === e.name);
  if (only.length && !only.includes(e.name)) { if (before) models.push(before); continue; }
  try { const m = await build(e); models.push(m); console.log(`${m.name.padEnd(28)} ${(m.size / 1e9).toFixed(1).padStart(5)} GB ${m.quantization} ${m.architecture} ${(m.parameters / 1e9).toFixed(1)}B ctx ${m.contextLength} experts ${m.expertsUsed}/${m.experts} share ${m.expertShare} cache/token ${m.cachePerToken} ${m.capabilities.join(',')}`); }
  catch (err) { console.log(`FAILED ${e.name}: ${err.message}`); process.exitCode = 1; if (before) models.push(before); }
}
fs.writeFileSync(OUT, `${JSON.stringify({ version: 1, updated: new Date().toISOString().slice(0, 10), source: 'registry.ollama.ai', models }, null, 1)}\n`);
