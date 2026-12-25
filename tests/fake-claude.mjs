// A stand-in for the `claude` command, for the tests. It speaks the same flags and stream-json output, and uses the MCP
// server it is given the way Claude Code does. A prompt line "TOOL <name> <json>" makes it call that tool.
import fs from 'node:fs';
import path from 'node:path';
const a = process.argv.slice(2), val = (f) => { const i = a.indexOf(f); return i < 0 ? undefined : a[i + 1]; };
const stateDir = process.env.FAKE_CLAUDE_STATE, state = (n) => path.join(stateDir, n);
const out = (o) => process.stdout.write(JSON.stringify(o) + '\n');
if (a[0] === '--version') { console.log('9.9.9 (Claude Code)'); process.exit(0); }
if (a[0] === 'auth' && a[1] === 'status') { console.log(JSON.stringify({ loggedIn: !fs.existsSync(state('signed-out')), email: 'person@example.com', token: 'MUST-NOT-BE-KEPT' })); process.exit(0); }
if (!a.includes('-p')) process.exit(2);
let prompt = ''; for await (const c of process.stdin) prompt += c;
fs.appendFileSync(state('calls.jsonl'), JSON.stringify({ args: a, prompt, system: fs.readFileSync(val('--system-prompt-file'), 'utf8'), env: Object.keys(process.env).filter((k) => /ANTHROPIC|CLAUDE_CODE_OAUTH/.test(k)) }) + '\n');
if (fs.existsSync(state('signed-out'))) { out({ type: 'result', subtype: 'success', is_error: true, result: 'Not logged in · Please run /login' }); process.exit(1); }
const known = () => { try { return JSON.parse(fs.readFileSync(state('sessions.json'), 'utf8')); } catch { return []; } };
const sid = val('--resume') || val('--session-id');
if (val('--resume') && !known().includes(sid)) { console.error('No conversation found with session ID: ' + sid); process.exit(1); }
fs.writeFileSync(state('sessions.json'), JSON.stringify([...new Set([...known(), sid])]));
const srv = JSON.parse(fs.readFileSync(val('--mcp-config'), 'utf8')).mcpServers.witmesh; let n = 0;
const rpc = async (method, params) => (await (await fetch(srv.url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...srv.headers }, body: JSON.stringify({ jsonrpc: '2.0', id: ++n, method, params }) })).json()).result;
await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'fake', version: '0' } });
const tools = (await rpc('tools/list', {})).tools;
out({ type: 'system', subtype: 'init', session_id: sid, tools: tools.map((t) => 'mcp__witmesh__' + t.name) });
const say = (t) => { out({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: t } } }); out({ type: 'assistant', message: { content: [{ type: 'text', text: t }] } }); };
let final = `tools:${tools.length} resumed:${!!val('--resume')}`;
const m = prompt.split('\n').pop().match(/^TOOL (\w+) (.*)$/);
if (m) {
  out({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'toolu_1', name: 'mcp__witmesh__' + m[1], input: JSON.parse(m[2]) }] } });
  const r = await rpc('tools/call', { name: m[1], arguments: JSON.parse(m[2]) });
  final = (r.isError ? 'tool-error: ' : 'tool-ok: ') + r.content[0].text.slice(0, 300);
}
if (/SLOW/.test(prompt)) await new Promise((r) => setTimeout(r, 20000));
say(final); out({ type: 'result', subtype: 'success', is_error: false, result: final, session_id: sid });
