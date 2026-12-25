// The Claude-account connection: WitMesh works through the official Claude Code, here played by tests/fake-claude.mjs.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { scratch, sleep } from './helpers.mjs';

const dir = scratch('claudecode'); process.env.WITMESH_TEST_OSAUTH = 'correct horse';
const state = fs.mkdtempSync(path.join(os.tmpdir(), 'witmesh-fakeclaude-')), work = fs.mkdtempSync(path.join(os.tmpdir(), 'witmesh-ccwork-'));
process.env.FAKE_CLAUDE_STATE = state; process.env.WITMESH_CLAUDE_BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fake-claude.mjs');
const { boot } = await import('../core/server.mjs');
const s = await boot({ uiPort: 0 }), base = `http://127.0.0.1:${s.uiPort}`;
const cookie = (await fetch(s.url, { redirect: 'manual' })).headers.get('set-cookie').split(';')[0];
const api = async (p, body) => { const r = await fetch(base + p, body === undefined ? { headers: { cookie } } : { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, ...(await r.json().catch(() => ({}))) }; };
after(() => { s.app.close(); s.door.close(); setTimeout(() => process.exit(0), 50).unref(); });
const done = async (conv) => { for (let i = 0; i < 400; i++) { await sleep(25); const c = await api('/api/conversation?id=' + conv); if (!c.running) return c.items; } throw new Error('the turn did not end'); };
const turn = async (text, extra = {}) => { const r = await api('/api/chat', { text, ...extra }); return { conv: r.conv, items: await done(r.conv) }; };
const calls = () => fs.readFileSync(path.join(state, 'calls.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const waitApproval = async () => { for (let i = 0; i < 200; i++) { const a = (await api('/api/state')).approvals; if (a.length) return a[0]; await sleep(20); } throw new Error('no approval was asked'); };

test('setup', async () => { assert.equal((await api('/api/setup', { role: 'personal', permissions: { mode: 'basic' }, lang: 'en' })).ok, true); });

test('it is offered next to the API-key providers, and needs Claude Code signed in', async () => {
  const cat = (await api('/api/state')).catalog;
  assert.ok(cat.find((x) => x.id === 'claude-code' && x.viaClaudeCode)); assert.ok(cat.find((x) => x.id === 'anthropic'), 'the API key stays an option');
  fs.writeFileSync(path.join(state, 'signed-out'), '');
  assert.deepEqual(await api('/api/provider/claude-code'), { status: 200, installed: true, signedIn: false, version: '9.9.9' });
  const r = await api('/api/provider/connect', { id: 'claude-code' }); assert.equal(r.status, 400); assert.match(r.error || r.message || JSON.stringify(r), /not signed in/);
  fs.unlinkSync(path.join(state, 'signed-out'));
  assert.equal((await api('/api/provider/connect', { id: 'claude-code' })).model, 'default');
});

test('nothing of the sign-in is kept: only the yes/no', async () => {
  const all = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? all(path.join(d, e.name)) : [fs.readFileSync(path.join(d, e.name), 'utf8')])).join('\n');
  const kept = all(dir) + JSON.stringify(await api('/api/state')) + JSON.stringify(await api('/api/provider/claude-code'));
  assert.doesNotMatch(kept, /MUST-NOT-BE-KEPT|person@example\.com/);
  const p = JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8')).accounts[0]; assert.equal(p.keySealed, null);
});

test('a turn runs through Claude Code as published: its own tools off, ours through MCP, no sign-in method narrowed', async () => {
  const t = await turn('hello there');
  assert.match(t.items.at(-1).text, /^tools:\d+ resumed:false$/); assert.ok(Number(t.items.at(-1).text.match(/tools:(\d+)/)[1]) > 10);
  const c = calls().at(-1), a = c.args;
  assert.equal(a[a.indexOf('--tools') + 1], ''); assert.ok(a.includes('--strict-mcp-config')); assert.equal(a[a.indexOf('--allowedTools') + 1], 'mcp__witmesh');
  for (const no of ['--bare', '--setting-sources', '--dangerously-skip-permissions', '--permission-mode']) assert.ok(!a.includes(no), no);
  assert.match(c.system, /You are WitMesh/); assert.equal(c.prompt, 'hello there');
  assert.deepEqual(fs.readdirSync(path.join(dir, 'claude-code')).filter((f) => f.startsWith('run-')), [], 'the run files with the MCP secret are removed');
});

test('the same conversation continues the same Claude Code session', async () => {
  const t = await turn('first'); const r = await api('/api/chat', { conv: t.conv, text: 'second' }); const items = await done(r.conv);
  assert.match(items.at(-1).text, /resumed:true/);
  const [a, b] = calls().slice(-2).map((c) => c.args); assert.equal(b[b.indexOf('--resume') + 1], a[a.indexOf('--session-id') + 1]);
});

test('a session Claude Code no longer has starts again with what was said before', async () => {
  const t = await turn('remember the word marmalade'); fs.writeFileSync(path.join(state, 'sessions.json'), '[]');
  const r = await api('/api/chat', { conv: t.conv, text: 'and now?' }); const items = await done(r.conv);
  assert.match(items.at(-1).text, /resumed:false/); assert.match(calls().at(-1).prompt, /earlier_in_this_conversation[\s\S]*marmalade[\s\S]*and now\?$/);
});

test('tools run here, through the device permissions: a read just runs, a delete asks first, own data is refused', async () => {
  const f = path.join(work, 'a.txt'); fs.writeFileSync(f, 'the content of a');
  const t = await turn('TOOL file_read ' + JSON.stringify({ path: f })); assert.match(t.items.at(-1).text, /^tool-ok: [\s\S]*the content of a/);
  assert.deepEqual(t.items.filter((i) => i.kind === 'tool' || i.kind === 'tool_result').map((i) => [i.kind, i.name]), [['tool', 'file_read'], ['tool_result', 'file_read']]);
  const r = await api('/api/chat', { text: 'TOOL file_delete ' + JSON.stringify({ path: f }) }); const ap = await waitApproval();
  assert.equal(ap.tool, 'file_delete'); assert.ok(fs.existsSync(f), 'nothing happens before the answer');
  await api('/api/approval', { id: ap.id, decision: 'deny' }); const items = await done(r.conv);
  assert.match(items.at(-1).text, /^tool-error: The user declined/); assert.ok(fs.existsSync(f));
  const own = await turn('TOOL file_read ' + JSON.stringify({ path: path.join(dir, 'config.json') })); assert.match(own.items.at(-1).text, /tool-error: Refused[\s\S]*own files/);
});

test('a task marked local asks before it goes to Claude', async () => {
  const before = calls().length, r = await api('/api/chat', { text: 'private thing', localOnly: true }); const ap = await waitApproval();
  assert.equal(ap.kind, 'cloud'); assert.equal(calls().length, before, 'Claude Code is not started before the answer');
  await api('/api/approval', { id: ap.id, decision: 'deny' }); const items = await done(r.conv); assert.match(items.at(-1).text, /not sent to a cloud model/); assert.equal(calls().length, before);
});

test('stop ends the Claude Code run', async () => {
  const r = await api('/api/chat', { text: 'SLOW' }); await sleep(600); const at = Date.now(); await api('/api/stop', { conv: r.conv });
  const items = await done(r.conv); assert.match(items.at(-1).text, /Stopped/); assert.ok(Date.now() - at < 5000);
});

test('signed out in the middle: the answer says where to sign in, and WitMesh offers no sign-in of its own', async () => {
  fs.writeFileSync(path.join(state, 'signed-out'), ''); const t = await turn('hi'); fs.unlinkSync(path.join(state, 'signed-out'));
  assert.match(t.items.at(-1).text, /Open Claude Code and sign in there/);
  const ui = fs.readFileSync(new URL('../ui/app.js', import.meta.url), 'utf8') + fs.readFileSync(new URL('../ui/index.html', import.meta.url), 'utf8');
  assert.doesNotMatch(ui, /claude\.ai\/(login|oauth)|console\.anthropic\.com\/oauth|oauth\/authorize/i);
});

test('the MCP door is loopback and needs this run\'s secret', async () => {
  const { run } = await import('../core/claudecode.mjs'); let port = 0;
  // read the port a run opens from the config file it writes, while a slow run is in flight
  const p = run({ conv: 'door', prompt: 'SLOW', system: 's', tools: [{ name: 'x', description: 'x', schema: { type: 'object', properties: {} } }], signal: (globalThis.ac = new AbortController()).signal, onTool: async () => ({ content: [{ type: 'text', text: 'ran' }] }), priorCount: 0, count: () => 1, transcript: () => [] }).catch(() => {});
  for (let i = 0; i < 100 && !port; i++) { await sleep(20); const f = fs.readdirSync(path.join(dir, 'claude-code')).find((n) => n.endsWith('.mcp.json')); if (f) port = Number(new URL(JSON.parse(fs.readFileSync(path.join(dir, 'claude-code', f), 'utf8')).mcpServers.witmesh.url).port); }
  const post = (headers) => fetch(`http://127.0.0.1:${port}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'x', arguments: {} } }) });
  assert.equal((await post({})).status, 403); assert.equal((await post({ authorization: 'Bearer wrong' })).status, 403);
  globalThis.ac.abort(); await p;
});
