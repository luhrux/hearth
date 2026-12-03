// Shrinks tool output before it reaches the model, keeping the parts that matter.
const ANSI = /\u001b(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007]*(?:\u0007|\u001b\\)|[@-Z\\-_])/g;
const NOISE = [/^npm (warn|WARN) (deprecated|install-scripts|EBADENGINE)/, /^\s*(added|changed|audited) \d+ packages?.* in /, /packages are looking for funding/, /run `npm fund`/, /^\s*(Downloading|Collecting|Using cached|Requirement already satisfied|Installing build dependencies|Getting requirements|Preparing metadata)\b/, /^\s*(Compiling|Downloaded|Checking|Fresh) \S+ v[\d.]+/, /^[\s━─╸#=.>\-|/\\%\d]+$/, /^\s*\d+%\s*[|[]/];
const IMPORTANT = /\b(error|fail(ed|ure)?|exception|traceback|panic|cannot|can't|not found|undefined|denied|refused|warning|assert|expected|unexpected|ready|listening|passed|success)/i;

export const stripAnsi = (s: string) => s.replace(ANSI, '');
export function compressOutput(raw: string, maxChars = 6000): string {
  const lines: string[] = []; let repeat = 0; let noise = 0;
  for (let line of stripAnsi(raw).replace(/\r\n/g, '\n').split('\n')) {
    if (line.includes('\r')) line = line.split('\r').filter((x) => x.trim()).pop() ?? '';
    line = line.trimEnd();
    if (line.length > 600) line = `${line.slice(0, 400)} ... [${line.length - 500} characters cut] ... ${line.slice(-100)}`;
    if (line && NOISE.some((re) => re.test(line)) && !/error/i.test(line)) { noise++; continue; }
    if (line === lines.at(-1)) { if (line) repeat++; continue; }
    if (repeat) { lines.push(`[previous line repeated ${repeat} more times]`); repeat = 0; }
    lines.push(line);
  }
  if (repeat) lines.push(`[previous line repeated ${repeat} more times]`);
  const text = lines.join('\n').trim();
  if (text.length <= maxChars) return text + (noise > 5 ? `\n[${noise} progress lines left out]` : '');
  // Keep the start, the end and any line in between that reports a problem or a result.
  const head: string[] = []; const tail: string[] = []; let h = 0; let t = 0; let i = 0; let j = lines.length - 1;
  while (i <= j && h + lines[i].length < maxChars * 0.25) h += lines[i].length + 1, head.push(lines[i++]);
  while (j >= i && t + lines[j].length < maxChars * 0.45) t += lines[j].length + 1, tail.unshift(lines[j--]);
  const mid: string[] = []; let m = 0;
  for (let k = i; k <= j; k++) if (IMPORTANT.test(lines[k]) && m + lines[k].length < maxChars * 0.25) m += lines[k].length + 1, mid.push(lines[k]);
  return [...head, `[... ${j - i + 1} lines left out${mid.length ? ', these mattered most:' : ''}]`, ...mid, ...(mid.length ? ['[...]'] : []), ...tail].join('\n');
}
export const clip = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, Math.max(0, n - 20))}... [${s.length - n + 20} more]`);

/** Counts changed lines without a full diff: common start and end are skipped, the rest is compared as a multiset. */
export function lineChange(before: string, after: string): { added: number; removed: number } {
  const a = before ? before.split('\n') : []; const b = after ? after.split('\n') : [];
  let s = 0; while (s < a.length && s < b.length && a[s] === b[s]) s++;
  let e = 0; while (e < a.length - s && e < b.length - s && a[a.length - 1 - e] === b[b.length - 1 - e]) e++;
  const left = new Map<string, number>(); for (const l of a.slice(s, a.length - e)) left.set(l, (left.get(l) ?? 0) + 1);
  let added = 0; let same = 0;
  for (const l of b.slice(s, b.length - e)) { const n = left.get(l) ?? 0; if (n) { left.set(l, n - 1); same++; } else added++; }
  return { added, removed: a.length - s - e - same };
}
