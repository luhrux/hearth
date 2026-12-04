import type { CustomTool } from '@shared/types';
import { WINDOWS } from '../platform/os';
import { parseCommand } from '../security/commands';
import { redact } from '../security/redact';
import { compressOutput } from '../services/text';
import { confirm, fail, type Tool } from './types';

export async function validateCustomTool(t: CustomTool, taken: Set<string>): Promise<void> {
  if (!/^[a-z][a-z0-9_]{2,40}$/.test(t.name)) throw new Error('The name must be 3 to 41 lower-case letters, digits or underscores, starting with a letter.');
  if (taken.has(t.name)) throw new Error('A tool with this name already exists.');
  if (!t.description.trim()) throw new Error('Describe what the tool does, so the model knows when to use it.');
  for (const p of t.parameters) if (!/^[a-zA-Z]\w{0,30}$/.test(p.name)) throw new Error(`"${p.name}" is not a valid parameter name.`);
  if (!t.command.trim()) throw new Error('A command is required.');
  const f = await parseCommand(t.command);
  if (f.errors.length) throw new Error(`The command cannot be read: ${f.errors[0]}`);
}
const text = (v: unknown) => (typeof v === 'object' ? JSON.stringify(v) : String(v ?? ''));
const assign = (name: string, v: unknown) => (WINDOWS ? `$${name} = '${text(v).replace(/['\u2018\u2019\u201a\u201b]/g, "''")}'` : `${name}='${text(v).replace(/\0/g, '').replace(/'/g, "'\\''")}'`);

/** A custom tool is a PowerShell or Bash command written by the user. Arguments arrive as variables and are never pasted into the code. */
export const customTool = (t: CustomTool): Tool => ({
  name: t.name, description: t.description.slice(0, 400),
  parameters: { type: 'object', properties: Object.fromEntries(t.parameters.map((p) => [p.name, { type: 'string', description: p.description }])), required: t.parameters.map((p) => p.name) },
  title: () => `Custom tool: ${t.name}`,
  run: async (args, ctx) => {
    if (ctx.conversation.mode === 'readonly') return fail('Read-only mode is on.');
    const vars = t.parameters.map((p) => assign(p.name, args?.[p.name])).join('\n');
    const no = await confirm(ctx, { tool: t.name, title: `Use your custom tool ${t.name}`, detail: redact(`${vars}\n${t.command}`), reasons: ['This runs the command you wrote for this tool.'], risk: 'ask', rule: `custom:${t.id}` });
    if (no) return fail(no);
    const r = await ctx.services.processes.runToEnd(ctx.conversation.id, `${vars}\n${t.command}`, ctx.conversation.workspace, ctx.services.settings().commandTimeoutSec * 1000, ctx.signal, ctx.onOutput);
    return { ok: r.exitCode === 0 && !r.timedOut, content: `${r.timedOut ? 'Stopped: time limit reached' : `Exit code ${r.exitCode}`}\n${compressOutput(r.output) || '(no output)'}` };
  },
});
