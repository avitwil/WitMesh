// Subscriptions through a vendor's own command-line agent (ChatGPT / Grok / Antigravity): the engine of WitBox, here
// driven against the stand-in agent tests/mock-acp-agent.mjs, which speaks the Agent Client Protocol like the real ones.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { scratch, sleep } from './helpers.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = scratch('cli'); process.env.WITMESH_TEST_OSAUTH = 'correct horse';
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'witmesh-cliwork-')), note = path.join(work, 'note.txt'), log = path.join(work, 'agent.log');
process.env.WITMESH_MOCK_ACP = path.join(here, 'mock-acp-agent.mjs'); process.env.MOCK_ACP_SCRIPT = path.join(here, 'mock-acp-brain.mjs');
process.env.MOCK_ACP_NOTE = note; process.env.MOCK_ACP_LOG = log;
const { boot } = await import('../core/server.mjs');
const s = await boot({ uiPort: 0 }), base = `http://127.0.0.1:${s.uiPort}`;
const cookie = (await fetch(s.url, { redirect: 'manual' })).headers.get('set-cookie').split(';')[0];
const api = async (p, body) => { const r = await fetch(base + p, body === undefined ? { headers: { cookie } } : { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(body) }); const j = await r.json().catch(() => ({})); return Array.isArray(j) ? j : { status: r.status, ...j }; };
after(() => { s.app.close(); s.door.close(); setTimeout(() => process.exit(0), 50).unref(); });
const done = async (conv) => { for (let i = 0; i < 600; i++) { await sleep(25); const c = await api('/api/conversation?id=' + conv); if (!c.running) return c.items; } throw new Error('the turn did not end'); };
const turn = async (text, extra = {}) => { const r = await api('/api/chat', { text, ...extra }); return { conv: r.conv, items: await done(r.conv) }; };
const waitApproval = async () => { for (let i = 0; i < 300; i++) { const a = (await api('/api/state')).approvals; if (a.length) return a[0]; await sleep(20); } throw new Error('no approval was asked'); };
const home = path.join(dir, 'cli', 'mock'), lines = () => fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const said = (items) => items.filter((i) => i.kind === 'assistant').map((i) => i.text).join('\n');

test('setup', async () => { assert.equal((await api('/api/setup', { role: 'personal', permissions: { mode: 'basic' }, lang: 'en' })).ok, true); });

test('the whole provider list of WitBox is offered, subscriptions included', async () => {
  const cat = (await api('/api/state')).catalog, ids = cat.map((x) => x.id);
  for (const id of ['openai', 'anthropic', 'xai', 'google', 'openrouter', 'deepseek', 'mistral', 'groq', 'together', 'fireworks', 'nvidia', 'huggingface', 'moonshot', 'zai', 'minimax', 'alibaba', 'ollama-cloud', 'ollama', 'lmstudio', 'custom', 'chatgpt', 'xai-grok', 'google-antigravity', 'claude-code']) assert.ok(ids.includes(id), id);
  assert.equal(cat.find((x) => x.id === 'chatgpt').sub.cli, 'codex'); assert.equal(cat.find((x) => x.id === 'google-antigravity').sub.experimental, true);
  const subs = await api('/api/provider/subscriptions');
  assert.equal(subs['mock-cli'].installed, true); assert.ok(subs.chatgpt.install.command && subs['xai-grok'].install.url);
});

test('Antigravity is connected only after the risk is accepted', async () => {
  const r = await api('/api/provider/connect', { id: 'google-antigravity' });
  assert.equal(r.status, 400); assert.match(r.error, /risk/);
});

test('a subscription needs the sign-in inside the vendor program; WitMesh keeps nothing of it', async () => {
  let r = await api('/api/provider/connect', { id: 'mock-cli' }); assert.equal(r.status, 400); assert.match(r.error, /not signed in/);
  assert.equal((await api('/api/provider/sub/status', { id: 'mock-cli' })).signedIn, false);
  fs.mkdirSync(home, { recursive: true }); fs.writeFileSync(path.join(home, 'auth.json'), JSON.stringify({ email: 'owner@example.test', secret: 'MUST-NOT-BE-KEPT' })); // what the vendor's own sign-in leaves in its home
  r = await api('/api/provider/connect', { id: 'mock-cli' }); assert.equal(r.status, 200, JSON.stringify(r));
  assert.deepEqual(r.models, ['mock-1', 'mock-mini']); assert.equal(r.cli, 'mock');
  const st = await api('/api/state'), a = st.config.accounts.find((x) => x.cli === 'mock');
  assert.ok(a && !a.hasKey); assert.doesNotMatch(JSON.stringify(st) + fs.readFileSync(path.join(dir, 'config.json'), 'utf8'), /MUST-NOT-BE-KEPT/);
  await api('/api/provider/choice', { mode: 'manual', current: a.id + ':mock-1' });
});

test('a turn runs through the agent, with WitMesh tools and nothing else', async () => {
  const { conv, items } = await turn('list my tasks');
  assert.ok(items.some((i) => i.kind === 'tool' && i.name === 'task_list'), JSON.stringify(items).slice(0, 600));
  assert.match(said(items), /Your tasks:/);
  const sess = lines().find((l) => l.session && l.tools.length);
  assert.ok(sess.tools.includes('task_list') && sess.tools.includes('file_write'));
  for (const k of sess.env) assert.doesNotMatch(k, /^WITMESH_(?!MCP_)/, 'nothing of WitMesh in the agent environment: ' + k);
  // the same conversation goes on inside the agent's own session
  const r = await api('/api/chat', { text: 'what did I say first', conv }); assert.match(said(await done(r.conv)), /asked for your tasks/);
});

test('a tool call still goes through the permissions: the person is asked, and a refusal holds', async () => {
  fs.writeFileSync(note, 'keep me');
  const r = await api('/api/chat', { text: 'delete the note' });
  const a = await waitApproval(); assert.match(JSON.stringify(a), /file_delete/);
  await api('/api/approval', { id: a.id, decision: 'deny' });
  await done(r.conv); assert.equal(fs.existsSync(note), true);
  const r2 = await api('/api/chat', { text: 'delete the note' }); const a2 = await waitApproval();
  await api('/api/approval', { id: a2.id, decision: 'allow' });
  await done(r2.conv); assert.equal(fs.existsSync(note), false);
});

test("the agent's own built-in tools are refused", async () => {
  const { items } = await turn('use your own shell');
  assert.equal(fs.existsSync(path.join(home, 'pwned')), false);
  assert.ok(lines().some((l) => l.builtin === 'denied'));
  assert.match(said(items), /refused/);
});

test('Stop works in the middle of an answer, and what was written stays', async () => {
  const r = await api('/api/chat', { text: 'talk slowly' }); await sleep(700);
  assert.equal((await api('/api/stop', { conv: r.conv })).ok, true);
  const items = await done(r.conv);
  assert.ok(items.some((i) => /Stopped/.test(i.text || '')), JSON.stringify(items).slice(-400));
  assert.match(said(items), /one two three/); assert.ok(said(items).length < 600);
});

test('a used-up limit is said in words', async () => {
  const { items } = await turn('limit');
  assert.match(JSON.stringify(items), /usage limit/i);
});

test('thinking level and fallback order are kept', async () => {
  const st = await api('/api/state'), a = st.config.accounts.find((x) => x.cli === 'mock');
  let r = await api('/api/provider/choice', { effort: 'high', fallback: [a.id + ':mock-mini', 'nope:x'] });
  assert.equal(r.effort, 'high'); assert.deepEqual(r.fallback, [a.id + ':mock-mini']);
  assert.equal((await api('/api/provider/choice', { effort: 'silly' })).status, 400);
  assert.equal((await api('/api/state')).models.effort, 'high');
});

test('usage limits are read from the vendor program', async () => {
  const q = await api('/api/provider/quotas'); assert.equal(q[0].plan, 'Mock Pro'); assert.equal(q[0].windows.length, 2);
});
