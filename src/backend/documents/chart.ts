import { esc } from './xml';

/** A chart as the model describes it. Values that are no numbers count as empty. */
export interface Chart { kind: 'bar' | 'line' | 'pie'; title?: string; labels: string[]; series: { name: string; values: (number | null)[] }[]; xLabel?: string; yLabel?: string }
export const WIDTH = 1200; export const HEIGHT = 720;
// Colors that stay apart for people who see red and green alike, in this order.
const COLORS = ['#2f6fdf', '#e8833a', '#2a9d8f', '#c2408f', '#8a63d2', '#d4a72c', '#5a7184', '#c0392b'];
const FONT = 'Segoe UI, Noto Sans, Helvetica, Arial, sans-serif';

/** Turns the arguments of the model into a chart, or says what is wrong. */
export function chartOf(a: Record<string, unknown>): Chart | string {
  const kind = String(a.type ?? 'bar'); if (!['bar', 'line', 'pie'].includes(kind)) return 'type must be bar, line or pie.';
  const labels = Array.isArray(a.labels) ? a.labels.map((x) => String(x ?? '')).slice(0, 200) : []; if (!labels.length) return 'labels is required: one name for each value, such as ["Jan","Feb","Mar"].';
  const num = (v: unknown) => { const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v.replace(/[\s,](?=\d{3}\b)/g, '')) : NaN; return Number.isFinite(n) ? n : null; };
  const raw = Array.isArray(a.series) ? a.series : []; const series = raw.slice(0, 8).map((s: any, i: number) => ({ name: String(s?.name ?? `Series ${i + 1}`), values: labels.map((_, k) => num(Array.isArray(s?.values) ? s.values[k] : undefined)) }));
  if (!series.length || series.every((s) => s.values.every((v) => v === null))) return 'series is required, such as [{"name":"Sales","values":[12,15,9]}], with one number for each label.';
  if (kind === 'pie' && series[0].values.some((v) => v !== null && v < 0)) return 'A pie chart cannot show negative values. Use a bar chart.';
  return { kind: kind as Chart['kind'], labels, series: kind === 'pie' ? series.slice(0, 1) : series, title: a.title ? String(a.title).slice(0, 120) : undefined, xLabel: a.x_label ? String(a.x_label).slice(0, 60) : undefined, yLabel: a.y_label ? String(a.y_label).slice(0, 60) : undefined };
}

/** A tidy number for the axis, such as 1.5k. */
const short = (n: number) => { const a = Math.abs(n); const f = (x: number, u: string) => `${+(x).toFixed(x < 10 ? 1 : 0)}${u}`; return a >= 1e9 ? f(n / 1e9, 'B') : a >= 1e6 ? f(n / 1e6, 'M') : a >= 1e4 ? f(n / 1e3, 'k') : `${+n.toFixed(2)}`; };
/** Steps of 1, 2 or 5 times a power of ten, so the lines fall on round numbers. */
function ticks(lo: number, hi: number): number[] {
  if (lo === hi) hi = lo + 1; const raw = (hi - lo) / 5; const p = 10 ** Math.floor(Math.log10(raw)); const step = [1, 2, 5, 10].map((m) => m * p).find((s) => s >= raw)!;
  const out: number[] = []; for (let v = Math.floor(lo / step) * step; v <= hi + step * 1e-9; v += step) out.push(+v.toFixed(10)); if (out.at(-1)! < hi) out.push(out.at(-1)! + step); return out;
}
const text = (x: number, y: number, t: string, o: { size?: number; anchor?: string; weight?: number; color?: string; rotate?: number } = {}) =>
  `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" font-size="${o.size ?? 15}" text-anchor="${o.anchor ?? 'middle'}" fill="${o.color ?? '#33404d'}"${o.weight ? ` font-weight="${o.weight}"` : ''}${o.rotate ? ` transform="rotate(${o.rotate} ${x.toFixed(1)} ${y.toFixed(1)})"` : ''}>${esc(t)}</text>`;
const fit = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);

export function chartSvg(c: Chart): string {
  const W = WIDTH; const H = HEIGHT; const top = c.title ? 70 : 30; const legend = c.series.length > 1 || c.kind === 'pie'; let body = '';
  if (c.title) body += text(W / 2, 44, c.title, { size: 26, weight: 600, color: '#1b2430' });
  if (c.kind === 'pie') {
    const v = c.series[0].values.map((x) => Math.max(0, x ?? 0)); const sum = v.reduce((a, b) => a + b, 0) || 1; const cx = 420; const cy = (top + H) / 2; const r = Math.min(300, (H - top - 40) / 2); let at = -Math.PI / 2;
    v.forEach((x, i) => {
      const color = COLORS[i % COLORS.length]; const part = x / sum; if (!part) return;
      if (part >= 0.9999) body += `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${color}"/>`;
      else { const end = at + part * Math.PI * 2; const p = (a: number) => `${(cx + r * Math.cos(a)).toFixed(1)} ${(cy + r * Math.sin(a)).toFixed(1)}`; body += `<path d="M${cx} ${cy} L${p(at)} A${r} ${r} 0 ${part > 0.5 ? 1 : 0} 1 ${p(end)} Z" fill="${color}" stroke="#fff" stroke-width="2"/>`; const mid = (at + end) / 2; if (part > 0.04) body += text(cx + r * 0.66 * Math.cos(mid), cy + r * 0.66 * Math.sin(mid) + 6, `${Math.round(part * 100)}%`, { size: 17, weight: 600, color: '#fff' }); at = end; }
    });
    c.labels.slice(0, 16).forEach((l, i) => { const y = top + 30 + i * 34; body += `<rect x="800" y="${y - 14}" width="18" height="18" rx="4" fill="${COLORS[i % COLORS.length]}"/>${text(830, y, `${fit(l, 26)}  ${short(v[i])}`, { anchor: 'start', size: 17 })}`; });
    return svg(body);
  }
  const all = c.series.flatMap((s) => s.values).filter((x): x is number => x !== null); const t = ticks(Math.min(0, ...all), Math.max(0, ...all)); const lo = t[0]; const hi = t.at(-1)!;
  const left = 90 + (c.yLabel ? 30 : 0); const right = W - 40; const bottom = H - (c.xLabel ? 110 : 80) - (legend ? 30 : 0); const plotTop = top + 10;
  const y = (v: number) => bottom - ((v - lo) / (hi - lo)) * (bottom - plotTop); const band = (right - left) / c.labels.length;
  for (const v of t) body += `<line x1="${left}" x2="${right}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" stroke="${v === 0 ? '#8a96a3' : '#e3e8ee'}" stroke-width="${v === 0 ? 1.5 : 1}"/>${text(left - 12, y(v) + 5, short(v), { anchor: 'end', size: 14, color: '#5b6774' })}`;
  const every = Math.ceil(c.labels.length / Math.floor((right - left) / 60)); const tilt = band < 90 && c.labels.some((l) => l.length > 6);
  c.labels.forEach((l, i) => { if (i % every) return; const x = left + band * (i + 0.5); body += tilt ? text(x, bottom + 22, fit(l, 18), { anchor: 'end', size: 14, rotate: -35, color: '#5b6774' }) : text(x, bottom + 26, fit(l, Math.max(6, Math.floor(band / 8))), { size: 14, color: '#5b6774' }); });
  if (c.kind === 'bar') {
    const n = c.series.length; const gap = band * 0.22; const w = (band - gap) / n;
    c.series.forEach((s, k) => s.values.forEach((v, i) => { if (v === null) return; const x = left + band * i + gap / 2 + w * k; const y0 = y(Math.max(0, lo)); const y1 = y(v); body += `<rect x="${x.toFixed(1)}" y="${Math.min(y0, y1).toFixed(1)}" width="${Math.max(1, w - 2).toFixed(1)}" height="${Math.abs(y1 - y0).toFixed(1)}" rx="${Math.min(4, w / 4).toFixed(1)}" fill="${COLORS[k % COLORS.length]}"/>`; if (n === 1 && c.labels.length <= 16) body += text(x + (w - 2) / 2, v >= 0 ? y1 - 8 : y1 + 20, short(v), { size: 14, color: '#33404d' }); }));
  } else {
    c.series.forEach((s, k) => {
      const color = COLORS[k % COLORS.length]; const pts = s.values.map((v, i) => (v === null ? null : [left + band * (i + 0.5), y(v)] as const));
      // Missing values break the line instead of joining over the gap.
      let d = ''; let pen = false; for (const p of pts) { if (!p) { pen = false; continue; } d += `${pen ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`; pen = true; }
      body += `<path d="${d}" fill="none" stroke="${color}" stroke-width="3.5" stroke-linejoin="round" stroke-linecap="round"/>`; if (c.labels.length <= 40) for (const p of pts) if (p) body += `<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="5" fill="#fff" stroke="${color}" stroke-width="3"/>`;
    });
  }
  if (c.xLabel) body += text((left + right) / 2, H - (legend ? 50 : 22), c.xLabel, { size: 16, weight: 600 });
  if (c.yLabel) body += text(32, (plotTop + bottom) / 2, c.yLabel, { size: 16, weight: 600, rotate: -90 });
  if (legend) { let x = left; c.series.forEach((s, k) => { body += `<rect x="${x}" y="${H - 34}" width="16" height="16" rx="4" fill="${COLORS[k % COLORS.length]}"/>${text(x + 24, H - 21, fit(s.name, 28), { anchor: 'start', size: 15 })}`; x += 48 + Math.min(28, s.name.length) * 8.5; }); }
  return svg(body);
}
const svg = (body: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}" font-family="${FONT}"><rect width="100%" height="100%" fill="#ffffff"/>${body}</svg>`;
