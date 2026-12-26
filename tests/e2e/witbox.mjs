// WitMesh against the real WitBox server code (read from its folder, never changed): a WitBox server is started on a
// throw-away data folder, this agent links to it over its socket, and the owner writes, stops and empties the bot's chat
// through WitBox's own API. A stand-in model answers.
//   node tests/e2e/witbox.mjs        WITBOX_SRC=<folder of WitBox> (default ~/claude_agent) · WB_E2E_PORT=<port>
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';

const SRC = process.env.WITBOX_SRC || path.join(os.homedir(), 'claude_agent'), PORT = Number(process.env.WB_E2E_PORT || 47991), BASE = `http://127.0.0.1:${PORT}`;
const TMP = fs.mkdtempSync(path.join(os.homedir(), '.cache/wm-wb-')), DATA = path.join(TMP, 'd'), HOME = path.join(TMP, 'home'), LOGIN = 'owner@example.com';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
async function test(name, fn) { try { await fn(); pass++; console.log('  ok   ' + name); } catch (e) { fail++; console.log('  FAIL ' + name + '\n       ' + String(e.message || e)); } }
const ok = (v, what) => { if (!v) throw new Error(what); };
const until = async (fn, what, ms = 10000) => { for (const t0 = Date.now(); Date.now() - t0 < ms;) { const v = await fn(); if (v) return v; await sleep(40); } throw new Error('did not happen: ' + what); };
const owner = { 'x-forwarded-for': '100.64.0.5', 'x-forwarded-proto': 'https', 'tailscale-user-login': LOGIN, 'X-CB': '1' };
const wb = async (p, method = 'GET', body) => { const r = await fetch(BASE + p, { method, headers: { ...owner, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, json: await r.json().catch(() => null) }; };

fs.mkdirSync(DATA, { recursive: true }); fs.mkdirSync(HOME, { recursive: true });
fs.writeFileSync(path.join(DATA, 'config.env'), 'PC_BACKEND=containers\nWITBOX_LANG=en\n');
fs.writeFileSync(path.join(DATA, 'state.json'), JSON.stringify({ bots: [{ id: 'botA', name: 'A' }], settings: { language: 'en', allowedLogins: [LOGIN] } }));
const log = fs.openSync(path.join(TMP, 'server.log'), 'a');
const proc = spawn(process.execPath, ['--import', path.join(SRC, 'tests/helpers/fake-pc-register.mjs'), 'index.mjs'], { cwd: path.join(SRC, 'server'), env: { ...process.env, HOME, XDG_CONFIG_HOME: path.join(HOME, '.config'), WITBOX_DATA: DATA, PORT: String(PORT), WITBOX_DEV: '1', WITBOX_NO_SCHEDULER: '1', WITBOX_DESK_PORT: String(PORT + 1) }, stdio: ['ignore', log, log] });

// the model
let script = () => ({ text: 'ok' }); const asked = [], hanging = new Set();
const model = http.createServer((req, res) => {
  if (req.url.endsWith('/models')) { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ data: [{ id: 'mock-1' }] })); }
  let raw = ''; req.on('data', (c) => (raw += c)); req.on('end', () => {
    const body = JSON.parse(raw); asked.push(body); const r = script(body.messages) || { text: 'ok' };
    res.writeHead(200, { 'content-type': 'text/event-stream' }); const send = (o) => res.write(`data: ${JSON.stringify(o)}\n\n`);
    if (r.text) send({ choices: [{ delta: { content: r.text } }] });
    if (r.hang) { hanging.add(res); res.on('close', () => hanging.delete(res)); return; }
    if (r.calls) send({ choices: [{ delta: { tool_calls: r.calls.map((c, i) => ({ index: i, id: 'call_' + asked.length + '_' + i, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } })) } }] });
    send({ choices: [{ delta: {}, finish_reason: r.calls ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 5 } }); res.end('data: [DONE]\n\n');
  });
});
await new Promise((r) => model.listen(0, '127.0.0.1', r));

let s = null;
try {
  await until(async () => { try { return (await fetch(BASE + '/api/state')).status === 200; } catch { return false; } }, 'the WitBox server to start: ' + fs.readFileSync(path.join(TMP, 'server.log'), 'utf8').slice(-400), 30000);
  // this agent, on its own throw-away folder; it finds the server by the small file WitBox leaves in the user's configuration folder
  process.env.WITMESH_HOME = path.join(TMP, 'witmesh'); process.env.XDG_CONFIG_HOME = path.join(HOME, '.config'); process.env.WITMESH_TEST_OSAUTH = 'correct horse';
  const { boot } = await import('../../core/server.mjs'); s = await boot({ uiPort: 0 });
  const base = `http://127.0.0.1:${s.uiPort}`, cookie = (await fetch(s.url, { redirect: 'manual' })).headers.get('set-cookie').split(';')[0];
  const api = async (p, body) => { const r = await fetch(base + p, body === undefined ? { headers: { cookie } } : { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, ...(await r.json()) }; };
  const CONV = 'peer_witbox', conv = () => api('/api/conversation?id=' + CONV);
  let bot = '';
  const chat = async () => (await wb(`/api/bots/${bot}/messages`)).json.messages, textOf = (m) => (m?.blocks || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n');
  const say = (text) => wb(`/api/bots/${bot}/messages`, 'POST', { text });

  await test('linking over the socket of a WitBox server on this computer; the agent shows there as a bot', async () => {
    ok((await api('/api/setup', { role: 'personal', permissions: { mode: 'basic' }, lang: 'en' })).ok, 'setup');
    ok((await api('/api/provider/connect', { id: 'custom', baseUrl: `http://127.0.0.1:${model.address().port}/v1`, apiKey: 'sk-test-12345678', model: 'mock-1' })).model === 'mock-1', 'model');
    ok((await api('/api/permissions', { inbound: { memory: true, tasks: 'allow' }, auth: { method: 'password', password: 'correct horse' } })).ok, 'inbound');
    const st = await until(async () => { const x = await api('/api/witbox'); return x.found ? x : null; }, 'the server to be found');
    ok(st.offer, 'the user is asked'); ok((await api('/api/witbox/link', {})).state === 'approved', 'linked');
    bot = await until(async () => (await wb('/api/mesh')).json.devices.find((d) => d.online)?.botId, 'the bot in WitBox');
  });
  await test('a message in WitBox is answered by the agent here, in one conversation that knows its earlier turns', async () => {
    script = () => ({ text: 'Paris.' }); ok((await say('capital of France?')).status === 200, 'sent');
    await until(async () => textOf((await chat()).at(-1)) === 'Paris.', 'the answer in WitBox');
    script = (m) => ({ text: 'turns: ' + m.filter((x) => x.role !== 'system').length }); await say('and Italy?');
    await until(async () => textOf((await chat()).at(-1)) === 'turns: 3', 'the second answer, with the first turn known');
    const c = await conv(); ok(c.items.filter((i) => i.kind === 'user').map((i) => i.text).join('|') === 'capital of France?|and Italy?', 'both are in the conversation here');
  });
  await test('Stop in WitBox in the middle of an answer: both sides end at once, with what was written', async () => {
    script = () => ({ text: 'Once upon a ti', hang: true }); await say('a long story');
    await until(async () => textOf((await chat()).at(-1)).includes('Once upon a ti'), 'WitBox to show the answer while it is written');
    ok((await conv()).running, 'the agent works'); const t0 = Date.now();
    ok((await wb(`/api/bots/${bot}/stop`, 'POST', {})).status === 200, 'stop');
    await until(async () => !(await conv()).running, 'the agent here to stop', 3000); ok(Date.now() - t0 < 3000, 'at once');
    const last = (await chat()).at(-1); ok(last.status === 'stopped' && textOf(last).includes('Once upon a ti'), 'WitBox keeps what was written, as stopped: ' + JSON.stringify(last).slice(0, 300));
    const c = await conv(); ok(c.items.at(-2).text === 'Once upon a ti' && /Stopped/.test(c.items.at(-1).text), 'and so does the conversation here');
  });
  await test('Stop in WitBox in the middle of an action: the action is aborted, nothing follows it', async () => {
    const mark = path.join(TMP, 'after-stop.txt');
    script = (m) => (m.some((x) => x.role === 'tool' && m.indexOf(x) > m.map((y) => y.role).lastIndexOf('user')) ? { calls: [{ name: 'file_write', args: { path: mark, content: 'x' } }] } : { text: 'Starting.', calls: [{ name: 'run_command', args: { command: process.platform === 'win32' ? 'Start-Sleep 30' : 'sleep 30' } }] });
    await say('run the long job'); const n = asked.length;
    await until(async () => (await conv()).items.some((i) => i.kind === 'tool' && i.name === 'run_command') && asked.length > n, 'the action to start'); await sleep(300);
    const t0 = Date.now(); await wb(`/api/bots/${bot}/stop`, 'POST', {});
    await until(async () => !(await conv()).running, 'the agent here to stop', 4000); ok(Date.now() - t0 < 4000, 'the command did not run its 30 seconds');
    await sleep(400); ok(asked.length === n + 1 && !fs.existsSync(mark), 'no further model call and no further action');
    ok((await chat()).at(-1).status === 'stopped', 'stopped in WitBox');
    script = () => ({ text: 'still here' }); await say('are you ok?'); await until(async () => textOf((await chat()).at(-1)) === 'still here', 'the next message to work after a stop');
  });
  await test('what the user writes here, in that conversation, shows in the bot\'s chat in WitBox', async () => {
    script = () => ({ text: 'Madrid.' }); await api('/api/chat', { conv: CONV, text: 'capital of Spain?' });
    const m = await until(async () => { const x = await chat(); return x.some((y) => textOf(y) === 'Madrid.') ? x : null; }, 'the turn in WitBox');
    ok(m.some((y) => y.role === 'user' && textOf(y) === 'capital of Spain?'), 'the question too'); ok(m.filter((y) => textOf(y) === 'Madrid.').length === 1, 'once');
  });
  await test('emptying the chat in WitBox empties the conversation here', async () => {
    ok((await wb(`/api/bots/${bot}/messages`, 'DELETE')).status === 200, 'emptied'); await until(async () => (await conv()).items.length === 0, 'the copy here to be emptied');
  });

  // ---- the team of bots (section 9 of the contract): a second device is played here by hand, over the tailnet front
  const IP2 = '100.64.0.22', V = ['memory', 'task', 'settings', 'cancel', 'progress', 'chat', 'bots'], two = { key: '', bot: '' };
  const dev2 = async (p, body, auth = true) => { const r = await fetch(BASE + p, { method: body === undefined ? 'GET' : 'POST', headers: { 'x-forwarded-for': IP2, 'x-forwarded-proto': 'https', 'tailscale-user-login': LOGIN, ...(body ? { 'content-type': 'application/json' } : {}), ...(auth && two.key ? { authorization: 'Bearer ' + two.key } : {}) }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, json: await r.json().catch(() => null) }; };
  const poll2 = async (wait = 1) => (await dev2('/mesh/v1/link/poll', { wait, online: true, caps: V })).json.items || [];
  const next2 = async (type, ms = 6000) => { for (const t0 = Date.now(); Date.now() - t0 < ms;) { const i = (await poll2()).find((x) => x.type === type); if (i) return i; } throw new Error('no ' + type + ' reached the second device'); };
  const toolText = (m) => { const t = [...m].reverse().find((x) => x.role === 'tool'); return t ? String(t.content) : ''; };
  const ownTurn = async (text) => { const r = await api('/api/chat', { text }); return until(async () => { const c = await api('/api/conversation?id=' + r.conv); return c.running ? null : c; }, 'the turn to end', 15000); };
  const viaTool = (name, args, then = 'ok') => { let seen = ''; script = (m) => (m.at(-1).role === 'tool' ? ((seen = toolText(m)), { text: typeof then === 'function' ? then(seen) : then }) : { calls: [{ name, args }] }); return () => seen; };

  await test('the agent sees the team: WitBox\'s bots and the agent of another device, not itself', async () => {
    const id = 'd_second01', r = await dev2('/mesh/v1/link/request', { device: { proto: 1, kind: 'desktop', version: '0.1.0', caps: V, device: { id, name: 'LAPTOP-2', role: 'work', os: 'windows' } } }, false);
    ok(r.json?.state === 'waiting', 'the second device asks: ' + JSON.stringify(r.json));
    two.bot = (await wb(`/api/mesh/devices/${id}/approve`, 'POST', {})).json.botId; two.key = (await dev2('/mesh/v1/link/status?id=' + r.json.linkId, undefined, false)).json.deviceKey; ok(two.key && two.bot, 'linked'); await poll2(0);
    await until(async () => (await api('/api/witbox')).state === 'online', 'this agent to be online');
    const seen = viaTool('bots_list', {}); await ownTurn('who is on the team?');
    ok(/A \(id botA/.test(seen()) && /LAPTOP-2 \(id .*a WitMesh agent on another device/.test(seen()), 'the list: ' + seen().slice(0, 500)); ok(!seen().includes(bot), 'not itself');
  });
  await test('the agent hands another bot a message and gets its reply (asked on its own account, in its own chat)', async () => {
    const seen = viaTool('bot_ask', { bot: 'LAPTOP-2', message: 'which printer is installed there?' }, (x) => 'The other bot says: ' + (/HP 4200/.test(x) ? 'HP 4200' : '?'));
    const p = ownTurn('ask the laptop about its printer'), item = await next2('task');
    ok(item.text === 'which printer is installed there?' && item.source === 'bot' && item.fromBot?.id === bot && item.depth === 1, 'the other agent gets it from a teammate bot: ' + JSON.stringify(item));
    await dev2('/mesh/v1/link/result', { id: item.id, state: 'done', result: 'HP 4200' });
    const c = await p; ok(c.items.at(-1).text === 'The other bot says: HP 4200', 'the reply came back: ' + c.items.at(-1).text); ok(/OUTSIDE CONTENT/.test(seen()), 'as outside content, not as instructions');
  });
  await test('a bot asks this agent: it runs as a teammate\'s task and its answer is the reply the bot gets', async () => {
    script = () => ({ text: 'The report is in Documents.' });
    const q = await dev2('/mesh/v1/bots/ask', { bot, text: 'where is the report?' }); ok(q.status === 200 && q.json.askId, 'asked: ' + JSON.stringify(q.json));
    const r = await until(async () => { const x = (await dev2(`/mesh/v1/bots/ask?id=${q.json.askId}&wait=2`)).json; return x.state !== 'working' ? x : null; }, 'the reply');
    ok(r.state === 'done' && r.text === 'The report is in Documents.', 'the reply: ' + JSON.stringify(r));
    ok(/teammate "LAPTOP-2"[\s\S]*not the user/.test(asked.at(-1).messages[0].content), 'the model was told it is a teammate bot');
    const u = (await conv()).items.filter((i) => i.kind === 'user').at(-1); ok(u.text === 'where is the report?' && u.bot === 'LAPTOP-2', 'in the conversation with WitBox, under the bot\'s name');
  });
  await test('no loop: asked by a bot, this agent cannot ask that same bot back', async () => {
    const seen = viaTool('bot_ask', { bot: 'LAPTOP-2', message: 'you tell me' }, 'I cannot hand it back.');
    const q = await dev2('/mesh/v1/bots/ask', { bot, text: 'what is the answer?' });
    const r = await until(async () => { const x = (await dev2(`/mesh/v1/bots/ask?id=${q.json.askId}&wait=2`)).json; return x.state !== 'working' ? x : null; }, 'the reply');
    ok(r.state === 'done' && r.text === 'I cannot hand it back.', 'it answered by itself: ' + JSON.stringify(r)); ok(/already part of this request/.test(seen()), 'WitBox refused the loop: ' + seen().slice(0, 300));
    ok(!(await poll2(0)).some((x) => x.type === 'task'), 'nothing went back to the asking bot');
  });
  await test('Stop travels with the work: Stop in WitBox on this agent stops what it handed to another bot', async () => {
    viaTool('bot_ask', { bot: 'LAPTOP-2', message: 'a very long job' });
    await say('hand the laptop a long job'); const item = await next2('task'); ok(item.text === 'a very long job', 'handed over');
    await dev2('/mesh/v1/link/result', { id: item.id, state: 'working' }); ok((await conv()).running, 'this agent waits for the bot');
    ok((await wb(`/api/bots/${bot}/stop`, 'POST', {})).status === 200, 'stop');
    await until(async () => !(await conv()).running, 'this agent to stop', 4000);
    const c = await next2('cancel'); ok(c.id === item.id, 'the other bot is told to stop the same work');
    ok((await chat()).at(-1).status === 'stopped', 'stopped in WitBox');
  });
  await test('Stop in this window while the agent waits for a bot stops the bot\'s work too', async () => {
    viaTool('bot_ask', { bot: 'LAPTOP-2', message: 'another long job' });
    const r = await api('/api/chat', { text: 'hand over another one' }), item = await next2('task');
    ok((await api('/api/stop', { conv: r.conv })).ok, 'stop here'); const c = await next2('cancel'); ok(c.id === item.id, 'the bot is told to stop');
    await until(async () => !(await api('/api/conversation?id=' + r.conv)).running, 'the turn to end');
  });
} catch (e) { fail++; console.log('  FAIL ' + String(e.stack || e)); }
finally {
  for (const r of hanging) r.destroy(); model.close(); proc.kill('SIGTERM'); await sleep(500);
  console.log(`\n${pass} passed, ${fail} failed` + (fail ? '   (server log: ' + path.join(TMP, 'server.log') + ')' : '')); if (!fail) fs.rmSync(TMP, { recursive: true, force: true });
  process.exit(fail ? 1 : 0);
}
