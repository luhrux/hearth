import type { CommandFacts } from './rules';

/**
 * Reads a Bash command without running it and lists every program, argument, redirection and text in it, also inside pipes,
 * substitutions and blocks. It knows the part of the language people use in commands. Whatever it does not know becomes an
 * error, and an error always leads to a question.
 */
export function parseBash(source: string): CommandFacts {
  const f: CommandFacts = { errors: [], commands: [], members: [], redirects: [], strings: [] };
  read(source.replace(/\r\n/g, '\n'), f, 0); return f;
}

interface Word { text: string; dynamic: boolean; quoted: boolean }
const OPENERS = new Set(['if', 'then', 'elif', 'else', 'while', 'until', 'do', '!', '{', 'time']);
const CLOSERS = new Set(['fi', 'done', '}']);
const UNKNOWN = new Set(['case', 'esac', 'select', 'function', 'coproc']);

function read(s: string, f: CommandFacts, depth: number) {
  const error = (t: string) => { if (!f.errors.includes(t)) f.errors.push(t); };
  if (depth > 8) return error('it is nested too deeply');
  let i = 0; let words: Word[] = []; let input: string | undefined; let heredocs: { end: string; tabs: boolean; plain: boolean; command: number }[] = []; let inFor = false; let inTest = false;

  /** The text between an opening bracket at `from` and its partner. Quotes and escapes inside are respected. */
  const balanced = (from: number, open: string, close: string): number => {
    let n = 0; let q = '';
    for (let k = from; k < s.length; k++) {
      const c = s[k];
      if (q) { if (c === '\\' && q === '"') k++; else if (c === q) q = ''; continue; }
      if (c === '\\') k++; else if (c === '"' || c === "'") q = c; else if (c === open) n++; else if (c === close && --n === 0) return k;
    }
    return -1;
  };
  /** What starts with a dollar sign or a backtick. Returns its source text, so paths such as $HOME/x stay recognizable. */
  const expansion = (): string => {
    const from = i;
    if (s[i] === '`') { const end = s.indexOf('`', i + 1); if (end < 0) { error('a backtick is not closed'); i = s.length; return s.slice(from); } read(s.slice(i + 1, end), f, depth + 1); i = end + 1; return s.slice(from, i); }
    if (s[i + 1] === '(' || s[i + 1] === '{') {
      const open = s[i + 1]; const end = balanced(i + 1, open, open === '(' ? ')' : '}'); if (end < 0) { error('a bracket is not closed'); i = s.length; return s.slice(from); }
      const inner = s.slice(i + 2, end); i = end + 1;
      if (open === '(' && !inner.startsWith('(')) read(inner, f, depth + 1);
      else { nested(inner); const value = /^\w+:?[-=+](.*)$/s.exec(inner)?.[1]; if (open === '{' && value) f.strings.push(value.replace(/^["']|["']$/g, '')); if (open === '{' && /@[A-Za-z]$|^!/.test(inner)) error('it uses an indirect variable'); }
      return s.slice(from, i);
    }
    i++; const m = /^(\w+|[?$!#@*-])/.exec(s.slice(i)); if (m) i += m[0].length; return s.slice(from, i);
  };
  /** Commands can hide inside arithmetic, default values and double quotes. */
  const nested = (t: string) => { for (const part of substitutions(t)) if (part === null) error('a bracket is not closed'); else read(part, f, depth + 1); };

  const word = (): Word => {
    const w: Word = { text: '', dynamic: false, quoted: false };
    while (i < s.length) {
      const c = s[i];
      if (c === '\\') { if (s[i + 1] === '\n') { i += 2; continue; } w.text += s[i + 1] ?? ''; w.quoted = true; i += 2; continue; }
      if (c === "'") { const end = s.indexOf("'", i + 1); if (end < 0) { error('a quote is not closed'); w.text += s.slice(i + 1); i = s.length; break; } w.text += s.slice(i + 1, end); w.quoted = true; i = end + 1; continue; }
      if (c === '"') {
        i++; w.quoted = true;
        while (i < s.length && s[i] !== '"') {
          if (s[i] === '\\') { if (s[i + 1] !== '\n') w.text += /[$`"\\]/.test(s[i + 1] ?? '') ? s[i + 1] : `\\${s[i + 1] ?? ''}`; i += 2; } else if (s[i] === '`' || (s[i] === '$' && /[\w({?$!#@*-]/.test(s[i + 1] ?? ''))) { w.text += expansion(); w.dynamic = true; } else w.text += s[i++];
        }
        if (i >= s.length) error('a quote is not closed'); i++; continue;
      }
      if (c === '$' && s[i + 1] === "'") { const end = /^\$'(?:[^'\\]|\\.)*'/s.exec(s.slice(i)); if (!end) { error('a quote is not closed'); i = s.length; break; } w.text += end[0].slice(2, -1); if (end[0].includes('\\')) w.dynamic = true; w.quoted = true; i += end[0].length; continue; }
      if (c === '$' && s[i + 1] === '"') { i++; continue; }
      if (c === '`' || (c === '$' && /[\w({?$!#@*-]/.test(s[i + 1] ?? ''))) { w.text += expansion(); w.dynamic = true; continue; }
      if ((c === '<' || c === '>') && s[i + 1] === '(' && !w.text) { const end = balanced(i + 1, '(', ')'); if (end < 0) { error('a bracket is not closed'); i = s.length; break; } read(s.slice(i + 2, end), f, depth + 1); w.text += s.slice(i, end + 1); w.dynamic = true; i = end + 1; continue; }
      if (/[\s;&|()<>]/.test(c)) break;
      if (c === '{' && /^\{[^\s{}]*(,|\.\.)[^\s{}]*\}/.test(s.slice(i))) w.dynamic = true;
      w.text += c; i++;
    }
    return w;
  };

  const finish = () => {
    const all = words; words = []; const stdin = input; input = undefined; if (inFor || !all.length) { inFor = false; all.forEach((w) => note(w)); return; }
    // NAME=value in front of a program, or on its own.
    while (all.length && !all[0].text.startsWith('=') && /^[A-Za-z_]\w*(\[[^\]]*\])?\+?=/.test(all[0].text)) { const w = all.shift()!; const at = w.text.indexOf('='); const off = /^(|:|cat|true|less|never)$/.test(w.text.slice(at + 1)); f.members.push(`${off ? 'off' : 'env'}:${w.text.slice(0, at).replace(/\[.*|\+$/g, '')}`); if (w.text.length > at + 1) note({ ...w, text: w.text.slice(at + 1) }); }
    if (!all.length) return;
    const [name, ...args] = all; args.forEach((w) => note(w));
    f.commands.push({ name: name.text, args: args.map((w) => w.text), dynamic: name.dynamic || (!name.quoted && /[*?[\]]/.test(name.text) && !/^\[\[?$/.test(name.text)), ...(stdin === undefined ? {} : { stdin }) });
    for (const h of heredocs) if (h.command < 0) h.command = f.commands.length - 1;
  };
  const note = (w: Word) => { f.strings.push(w.text); const b = /\{([^{}\s]*,[^{}\s]*)\}/.exec(w.text); if (b) b[1].split(',').forEach((x) => f.strings.push(w.text.slice(0, b.index) + x + w.text.slice(b.index + b[0].length))); };

  while (i < s.length) {
    const c = s[i];
    if (c === '\\' && s[i + 1] === '\n') { i += 2; continue; }
    if (c === ' ' || c === '\t') { i++; continue; }
    if (c === '#') { while (i < s.length && s[i] !== '\n') i++; continue; }
    if (inTest && (c === '&' || c === '|' || c === '<' || c === '>' || c === '(' || c === ')')) { i++; continue; }
    if (c === '\n') {
      finish(); i++;
      for (const h of heredocs) {
        const lines: string[] = []; let closed = false;
        while (i < s.length) { const n = s.indexOf('\n', i); const raw = s.slice(i, n < 0 ? s.length : n); i = n < 0 ? s.length : n + 1; const l = h.tabs ? raw.replace(/^\t+/, '') : raw; if (l === h.end) { closed = true; break; } lines.push(l); }
        if (!closed) error(`the text up to ${h.end} is not closed`); const body = lines.join('\n'); if (!h.plain) nested(body);
        const to = f.commands[h.command]; if (to) to.stdin = body; else f.strings.push(body);
      }
      heredocs = []; continue;
    }
    if (c === ';') { if (s[i + 1] === ';') error('it uses "case"'); finish(); i++; continue; }
    if (c === '|') { finish(); i += s[i + 1] === '|' || s[i + 1] === '&' ? 2 : 1; continue; }
    if (c === '&' && s[i + 1] !== '>') { finish(); if (s[i + 1] === '&') i += 2; else i++; continue; }
    if (c === '(') {
      if (words.length) { error(words.at(-1)!.text.endsWith('=') ? 'it uses a list' : 'it defines a function or uses a special pattern'); finish(); i++; continue; }
      if (s[i + 1] === '(') { const end = balanced(i, '(', ')'); if (end < 0) { error('a bracket is not closed'); return; } nested(s.slice(i + 2, end)); i = end + 1; continue; }
      i++; continue;
    }
    if (c === ')') { finish(); i++; continue; }
    const r = /^(?:(\d*)(<<<|<<-|<<|<>|<&|>&|>>|>\||<|>)|(&>>|&>))/.exec(s.slice(i));
    if (r && !/^[<>]\(/.test(s.slice(i))) {
      const op = r[2] ?? r[3]; i += r[0].length; while (s[i] === ' ' || s[i] === '\t') i++; const from = i; const w = word(); if (i === from) { error('a redirection has no target'); continue; }
      if (op === '<<' || op === '<<-') heredocs.push({ end: w.text, tabs: op === '<<-', plain: w.quoted, command: -1 }); // Filled in as soon as the program it belongs to is complete.
      else if (op === '<<<') { input = w.text; f.strings.push(w.text); } else if ((op === '>&' || op === '<&') && /^(\d+|-)-?$/.test(w.text)) continue;
      else if (op === '<') note(w); else { f.redirects.push(w.text); if (w.dynamic) f.strings.push(w.text); }
      if (/^\/dev\/(tcp|udp)\//.test(w.text)) error('it opens a network connection by itself'); continue;
    }
    const from = i; const w = word(); if (i === from) { error(`"${s[i]}" stands in an unexpected place`); i++; continue; }
    if (!words.length && !w.quoted && !w.dynamic) {
      if (UNKNOWN.has(w.text)) error(`it uses "${w.text}"`);
      if (OPENERS.has(w.text) || CLOSERS.has(w.text)) continue;
      if (w.text === 'for') { const m = /^\s+[A-Za-z_]\w*\s*(?:(in)\b)?/.exec(s.slice(i)); if (!m) { error('it uses an unusual loop'); continue; } i += m[0].length; inFor = true; continue; }
      if (w.text === '[[') inTest = true;
    }
    words.push(w); if (inTest && w.text === ']]') inTest = false;
  }
  if (heredocs.length) error('a text block is not closed'); if (inTest) error('a test is not closed'); finish();
}

/** The contents of every $(...) and `...` in a text that is not read as a command itself. Null for one that is not closed. */
function substitutions(t: string): (string | null)[] {
  const out: (string | null)[] = [];
  for (let i = 0; i < t.length; i++) {
    if (t[i] === '\\') { i++; continue; }
    if (t[i] === '`') { const e = t.indexOf('`', i + 1); out.push(e < 0 ? null : t.slice(i + 1, e)); if (e < 0) return out; i = e; continue; }
    if (t[i] === '$' && t[i + 1] === '(') {
      let n = 0; let e = -1; let q = ''; for (let k = i + 1; k < t.length; k++) { const c = t[k]; if (q) { if (c === '\\' && q === '"') k++; else if (c === q) q = ''; continue; } if (c === '\\') k++; else if (c === '"' || c === "'") q = c; else if (c === '(') n++; else if (c === ')' && --n === 0) { e = k; break; } }
      if (e < 0) { out.push(null); return out; } const inner = t.slice(i + 2, e); if (inner.startsWith('(')) out.push(...substitutions(inner)); else out.push(inner); i = e;
    }
  }
  return out;
}
