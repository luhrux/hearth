import { randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { AppEvent, McpServerConfig, McpServerState } from '@shared/types';
import type { Database } from '../database/db';
import { redact, safeEnv } from '../security/redact';
import { compressOutput } from '../services/text';
import { confirm, fail, type Host, type JsonSchema, type Tool } from '../tools/types';

const SEALED = 'sealed:1:'; const lostText = (l: string[]) => `The stored value of ${l.join(', ')} can only be read with the user account that saved it. Enter it again.`;
interface Live { client: Client | null; state: McpServerState; schemas: Map<string, JsonSchema> }
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 24) || 'server';

/** Connects to MCP servers. A tool reaches the model only after the user has approved that exact tool. */
export class McpManager {
  private live = new Map<string, Live>();
  constructor(private db: Database, private emit: (e: AppEvent) => void, private host: Host = {}) {
    for (const c of db.mcpServers()) {
      const { env, lost } = this.open(c.env ?? {}); this.live.set(c.id, { client: null, schemas: new Map(), state: { ...c, env, status: lost.length ? 'error' : 'off', error: lost.length ? lostText(lost) : '', tools: [] } });
      // Values from before this was encrypted are protected now.
      if (host.seal && Object.values(c.env ?? {}).some((v) => v && !v.startsWith(SEALED))) this.store({ ...c, env });
    }
  }
  private open(env: Record<string, string>) {
    const lost: string[] = []; const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(env)) { if (!v.startsWith(SEALED)) { out[k] = v; continue; } try { out[k] = this.host.unseal!(v.slice(SEALED.length)); } catch { out[k] = ''; lost.push(k); } }
    return { env: out, lost };
  }
  private store(c: McpServerConfig) { const { seal } = this.host; this.db.saveMcpServer({ ...c, env: seal ? Object.fromEntries(Object.entries(c.env).map(([k, v]) => [k, v ? SEALED + seal(v) : v])) : c.env }); }
  list(): McpServerState[] { return [...this.live.values()].map((l) => l.state); }
  private publish() { this.emit({ type: 'mcp', servers: this.list() }); }
  async startAll() { await Promise.all([...this.live.values()].filter((l) => l.state.enabled).map((l) => this.connect(l.state.id))); }
  async stopAll() { await Promise.all([...this.live.keys()].map((id) => this.disconnect(id))); }

  async save(c: Omit<McpServerConfig, 'id'> & { id?: string }) {
    const old = c.id ? this.live.get(c.id)?.state : undefined;
    if (!c.name?.trim()) throw new Error('Give the server a name.');
    if (c.transport === 'stdio' && !c.command?.trim()) throw new Error('A command is required.');
    if (c.transport === 'http') { const u = new URL(c.url); if (!/^https?:$/.test(u.protocol)) throw new Error('The address must start with http:// or https://'); }
    const clean: McpServerConfig = { id: c.id ?? randomUUID(), name: c.name.trim(), transport: c.transport === 'http' ? 'http' : 'stdio', command: c.command ?? '', args: (c.args ?? []).map(String), env: c.env ?? {}, url: c.url ?? '', enabled: !!c.enabled, approvedTools: c.approvedTools ?? [] };
    // A different program behind the same name must earn its approvals again.
    if (old && (old.command !== clean.command || old.url !== clean.url || old.args.join('\0') !== clean.args.join('\0'))) clean.approvedTools = [];
    if (this.host.noSeal && Object.values(clean.env).some(Boolean)) throw new Error(this.host.noSeal);
    this.store(clean);
    const l = this.live.get(clean.id) ?? { client: null, schemas: new Map(), state: { ...clean, status: 'off' as const, error: '', tools: [] } };
    l.state = { ...l.state, ...clean, tools: l.state.tools.map((t) => ({ ...t, approved: clean.approvedTools.includes(t.name) })) };
    this.live.set(clean.id, l);
    if (clean.enabled) await this.connect(clean.id); else await this.disconnect(clean.id);
    return l.state;
  }
  async remove(id: string) { await this.disconnect(id); this.live.delete(id); this.db.deleteMcpServer(id); this.publish(); }
  approve(id: string, tool: string, approved: boolean) {
    const l = this.live.get(id); if (!l) return;
    const set = new Set(l.state.approvedTools); if (approved) set.add(tool); else set.delete(tool);
    l.state = { ...l.state, approvedTools: [...set], tools: l.state.tools.map((t) => (t.name === tool ? { ...t, approved } : t)) };
    const { status: _s, error: _e, tools: _t, ...config } = l.state; this.store(config); this.publish();
  }
  async connect(id: string) {
    const l = this.live.get(id); if (!l) return;
    await this.disconnect(id, false);
    const s = l.state; l.state = { ...s, status: 'connecting', error: '' }; this.publish();
    let stderr = '';
    try {
      const client = new Client({ name: 'hearth', version: '0.5.0' });
      const transport = s.transport === 'http' ? new StreamableHTTPClientTransport(new URL(s.url))
        : new StdioClientTransport({ command: s.command, args: s.args, env: { ...Object.fromEntries(Object.entries(safeEnv()).filter((e): e is [string, string] => typeof e[1] === 'string')), ...s.env }, stderr: 'pipe' });
      if (transport instanceof StdioClientTransport) transport.stderr?.on('data', (d) => { stderr = (stderr + d).slice(-1500); });
      await client.connect(transport as Parameters<Client['connect']>[0], { timeout: 60000 });
      const { tools } = await client.listTools(undefined, { timeout: 30000 });
      l.client = client; l.schemas = new Map(tools.map((t) => [t.name, t.inputSchema as JsonSchema]));
      client.onclose = () => { if (l.client === client) { l.client = null; l.state = { ...l.state, status: 'error', error: 'The server closed the connection.' }; this.publish(); } };
      l.state = { ...l.state, status: 'connected', tools: tools.map((t) => ({ name: t.name, description: t.description ?? '', readOnly: !!t.annotations?.readOnlyHint, approved: l.state.approvedTools.includes(t.name) })) };
    } catch (e) { l.state = { ...l.state, status: 'error', error: redact(`${(e as Error).message}${stderr ? `\n${stderr.trim()}` : ''}`).slice(0, 1500), tools: [] }; }
    this.publish();
  }
  private async disconnect(id: string, publish = true) { const l = this.live.get(id); if (!l) return; const c = l.client; l.client = null; await c?.close().catch(() => undefined); l.state = { ...l.state, status: 'off' }; if (publish) this.publish(); }

  tools(): Tool[] {
    return [...this.live.values()].filter((l) => l.client && l.state.enabled).flatMap((l) => l.state.tools.filter((t) => t.approved).map((t): Tool => ({
      name: `mcp_${slug(l.state.name)}_${t.name}`.replace(/[^\w-]/g, '_').slice(0, 64), description: `(${l.state.name}) ${t.description}`.slice(0, 400), parameters: l.schemas.get(t.name) ?? { type: 'object', properties: {} },
      // Read-only is only a claim by the server, so it is not used to skip the question.
      title: () => `${l.state.name}: ${t.name}`,
      run: async (args, ctx) => {
        if (!l.client) return fail(`The MCP server "${l.state.name}" is not connected.`);
        if (ctx.conversation.mode === 'readonly') return fail('Read-only mode is on.');
        const no = await confirm(ctx, { tool: 'mcp', title: `Use ${t.name} from ${l.state.name}`, detail: redact(JSON.stringify(args, null, 2)).slice(0, 2000), reasons: ['This tool comes from an MCP server that runs outside Hearth.'], risk: 'ask', rule: `mcp:${l.state.id}:${t.name}` });
        if (no) return fail(no);
        const r: any = await l.client.callTool({ name: t.name, arguments: args }, undefined, { timeout: 120000, signal: ctx.signal });
        const text = (r.content ?? []).map((c: any) => (c.type === 'text' ? c.text : c.type === 'resource' ? c.resource?.text ?? `[${c.resource?.uri}]` : `[${c.type}]`)).join('\n') || JSON.stringify(r.structuredContent ?? '');
        return { ok: !r.isError, content: `${r.isError ? 'Error: ' : ''}${compressOutput(redact(text), 8000)}` };
      },
    })));
  }
}
