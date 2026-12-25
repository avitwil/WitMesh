#!/usr/bin/env node
// End to end, with the REAL network component: four WitMesh agents, each with its own built-in Tailscale node, on a
// local Headscale (never the system Tailscale, never a real tailnet).
//   A "desk"    owner's desktop, role work        B "laptop"  owner's desktop, role personal
//   S "box"     owner's server (only receives)    C "other"   ANOTHER user's device
// Run: node tests/e2e/mesh.mjs      (needs net/bin built, and a Headscale binary: HEADSCALE=… or ~/.cache/witbox-go)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { mockModel, sleep } from '../helpers.mjs';
import * as totp from '../../core/totp.mjs';

const ROOT = path.resolve(import.meta.dirname, '../..'), GOH = process.env.WITBOX_GO_HOME || path.join(os.homedir(), '.cache/witbox-go');
const HEADSCALE = process.env.HEADSCALE || fs.readdirSync(path.join(GOH, 'headscale')).filter((f) => /^headscale_.*linux_amd64$/.test(f)).map((f) => path.join(GOH, 'headscale', f)).pop();
const W = fs.mkdtempSync(path.join(os.tmpdir(), 'witmesh-e2e-')), PORT = Number(process.env.E2E_PORT || 18280), CONTROL = `http://127.0.0.1:${PORT}`;
const procs = [], results = []; let failed = 0;
const check = (name, ok, detail = '') => { results.push({ name, ok }); if (!ok) failed++; console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${name}${detail ? ' — ' + detail : ''}`); };
const say = (t) => console.log('\n== ' + t);
const cleanup = () => { for (const p of procs) try { process.kill(-p.pid, 'SIGKILL'); } catch { try { p.kill('SIGKILL'); } catch {} } if (!process.env.KEEP) fs.rmSync(W, { recursive: true, force: true }); else console.log('kept ' + W); };
process.on('exit', cleanup); process.on('SIGINT', () => process.exit(130));
process.on('uncaughtException', (e) => { console.log('CRASH', e.stack); for (const n of ['desk', 'laptop', 'box']) try { console.log(`--- ${n} log\n` + fs.readFileSync(path.join(W, n + '.log'), 'utf8').split('\n').slice(-15).join('\n')); } catch {} process.exit(1); });
const bg = (cmd, args, opt = {}) => { const log = fs.openSync(path.join(W, (opt.name || path.basename(cmd)) + '.log'), 'a'); const p = spawn(cmd, args, { stdio: ['ignore', log, log], detached: true, ...opt }); procs.push(p); return p; };
const until = async (fn, what, ms = 60000) => { const t0 = Date.now(); for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() - t0 > ms) throw new Error('timed out: ' + what); await sleep(300); } };
const hs = (...a) => execFileSync(HEADSCALE, ['-c', path.join(W, 'headscale.yaml'), ...a], { encoding: 'utf8' });

// ---- headscale
say(`headscale on ${CONTROL}`);
fs.writeFileSync(path.join(W, 'headscale.yaml'), `server_url: ${CONTROL}
listen_addr: 127.0.0.1:${PORT}
metrics_listen_addr: 127.0.0.1:${PORT + 1}
grpc_listen_addr: 127.0.0.1:${PORT + 2}
grpc_allow_insecure: true
noise: { private_key_path: ${W}/noise.key }
prefixes: { v4: 100.127.79.0/24, v6: "fd7a:115c:a1e0:79::/64", allocation: sequential }
derp:
  server: { enabled: true, region_id: 999, region_code: e2e, region_name: e2e, verify_clients: false, stun_listen_addr: "127.0.0.1:${PORT + 3}", private_key_path: ${W}/derp.key, automatically_add_embedded_derp_region: true, ipv4: 127.0.0.1 }
  urls: []
  paths: []
  auto_update_enabled: false
disable_check_updates: true
database: { type: sqlite, sqlite: { path: ${W}/db.sqlite, write_ahead_log: true } }
log: { level: info }
dns: { magic_dns: true, base_domain: e2e.test, override_local_dns: false, nameservers: { global: [] } }
unix_socket: ${W}/hs.sock
unix_socket_permission: "0700"
logtail: { enabled: false }
`);
bg(HEADSCALE, ['-c', path.join(W, 'headscale.yaml'), 'serve'], { name: 'headscale' });
await until(async () => (await fetch(CONTROL + '/health')).ok, 'headscale start');
hs('users', 'create', 'owner', '--email', 'owner@example.com'); hs('users', 'create', 'stranger', '--email', 'stranger@example.com');
const userId = (n) => String(JSON.parse(hs('users', 'list', '-o', 'json')).find((u) => u.name === n).id);
const keyFor = (n) => JSON.parse(hs('preauthkeys', 'create', '--user', userId(n), '--reusable', '-o', 'json')).key;
const OWNER_KEY = keyFor('owner'), STRANGER_KEY = keyFor('stranger');

// ---- the agents
const PW = 'the computer password';
async function agent(name, { role, kind = 'desktop', key, port, model: script }) {
  const home = path.join(W, name), env = { ...process.env, WITMESH_HOME: home, WITMESH_NET_CONTROL_URL: CONTROL, WITMESH_NET_AUTHKEY: key || '', WITMESH_TEST_OSAUTH: PW, WITMESH_DEBUG: '1' };
  const cli = (...a) => spawnSync(process.execPath, [path.join(ROOT, 'bin/witmesh.mjs'), ...a], { env, encoding: 'utf8' });
  const r = cli('setup', '--role', role, '--kind', kind, '--name', name, '--lang', 'en', '--mesh'); if (r.status) throw new Error(r.stderr);
  const proc = bg(process.execPath, [path.join(ROOT, 'bin/witmesh.mjs'), 'start', '--port', String(port)], { env, name });
  const url = await until(async () => fs.readFileSync(path.join(home, 'ui.url'), 'utf8'), name + ' start'), base = `http://127.0.0.1:${port}`;
  const cookie = (await fetch(url, { redirect: 'manual' })).headers.get('set-cookie').split(';')[0];
  const api = async (p, body) => { const r = await fetch(base + p, body === undefined ? { headers: { cookie, connection: 'close' } } : { method: 'POST', headers: { cookie, 'content-type': 'application/json', connection: 'close' }, body: JSON.stringify(body) }); return { status: r.status, ...(await r.json().catch(() => ({}))) }; };
  const a = { name, home, api, proc, script: script || (() => ({ text: `${name} says ok` })) };
  a.model = await mockModel((m, n, b) => a.script(m, n, b));
  a.apiKey = `sk-${name}-PRIVATE-KEY-0001`;
  const c = await api('/api/provider/connect', { id: 'custom', baseUrl: a.model.url, apiKey: a.apiKey, model: 'mock-1' }); if (c.status !== 200) throw new Error('provider: ' + JSON.stringify(c));
  a.state = () => api('/api/state');
  a.approval = (kind, ms = 30000) => until(async () => (await a.state()).approvals.find((x) => !kind || x.kind === kind), `${name}: approval ${kind}`, ms);
  a.answer = (id, decision = 'allow') => api('/api/approval', { id, decision });
  a.turn = async (text, extra = {}) => { const r = await api('/api/chat', { text, ...extra }); return { conv: r.conv, done: () => until(async () => { const c = await api('/api/conversation?id=' + r.conv); return c.running ? null : c.items; }, name + ' turn', 90000) }; };
  a.running = () => until(async () => { const s = await a.state(); return s.mesh.state === 'running' ? s.mesh : null; }, name + ' tailscale running', 90000);
  a.sees = (other, ms = 60000) => until(async () => { const r = await api('/api/mesh/refresh', {}); return r.devices?.find((d) => d.name === other && d.online); }, `${name} sees ${other}`, ms);
  return a;
}
const lastTool = (m) => { const t = [...m].reverse().find((x) => x.role === 'tool'); return t ? String(t.content) : ''; };

try {
  say('four agents start, each with its own built-in Tailscale node');
  const A = await agent('desk', { role: 'work', port: PORT + 10 });                       // no key: the owner signs in with a link
  const B = await agent('laptop', { role: 'personal', key: OWNER_KEY, port: PORT + 11 });
  const S = await agent('box', { role: 'server', kind: 'server', key: OWNER_KEY, port: PORT + 12 });
  const C = await agent('other', { role: 'personal', key: STRANGER_KEY, port: PORT + 13 });

  say('sign-in: a device without a key shows a Tailscale link; after the owner signs in it is connected');
  const need = await until(async () => { const s = await A.state(); return s.mesh.state === 'needs-login' && s.mesh.authUrl ? s.mesh : null; }, 'desk needs-login', 90000);
  check('desk shows a sign-in link', /^http/.test(need.authUrl), need.authUrl);
  hs('auth', 'register', '--auth-id', need.authUrl.split('/').pop(), '--user', 'owner');
  const meshA = await A.running(), meshB = await B.running(); await S.running(); const meshC = await C.running();
  check('desk is connected as the owner', meshA.self.login === 'owner@example.com' || /owner/.test(meshA.self.login), meshA.self.login);
  check('node names start with witmesh-', meshA.self.name.startsWith('witmesh-') && meshB.self.name.startsWith('witmesh-'), `${meshA.self.name}, ${meshB.self.name}`);

  say('same account only');
  await A.sees('laptop'); await B.sees('desk'); await A.sees('box'); await S.sees('desk'); await B.sees('box');
  check('the owner\'s devices find each other', true);
  await sleep(4000);
  const seenByA = (await A.api('/api/mesh/refresh', {})).devices.map((d) => d.name), seenByC = (await C.api('/api/mesh/refresh', {})).devices.map((d) => d.name);
  check("another user's device is not listed", !seenByA.includes('other'), seenByA.join(','));
  check("the other user's device sees none of the owner's", seenByC.length === 0, seenByC.join(',') || 'none');
  // a bare Tailscale node of the stranger calls desk's port directly
  const goEnv = { ...process.env, GOROOT: path.join(GOH, 'go'), GOPATH: path.join(GOH, 'gopath'), GOCACHE: path.join(GOH, 'gocache'), GOMODCACHE: path.join(GOH, 'gomodcache'), GOTOOLCHAIN: 'local', CGO_ENABLED: '0', GOFLAGS: '-mod=mod', GOPROXY: 'off', PATH: path.join(GOH, 'go/bin') + ':' + process.env.PATH };
  const built = spawnSync('go', ['build', '-o', path.join(W, 'probe'), './e2e/probe'], { cwd: path.join(ROOT, 'net'), env: goEnv, encoding: 'utf8' });
  if (built.status === 0) {
    const ipA = meshA.self.ips.find((i) => !i.includes(':'));
    const p1 = spawnSync(path.join(W, 'probe'), ['--dir', path.join(W, 'probe-stranger'), '--control-url', CONTROL, '--url', `http://${ipA}:8765/mesh/v1/hello`], { env: { ...process.env, PROBE_AUTHKEY: STRANGER_KEY }, encoding: 'utf8' });
    check("another user's node calling a WitMesh device directly is refused (403)", p1.stdout.trim() === '403', p1.stdout.trim());
    const p2 = spawnSync(path.join(W, 'probe'), ['--dir', path.join(W, 'probe-owner'), '--control-url', CONTROL, '--url', `http://${ipA}:8765/mesh/v1/memory/query`], { env: { ...process.env, PROBE_AUTHKEY: OWNER_KEY }, encoding: 'utf8' });
    check("the owner's own node that has not joined gets no memory (not 200)", p2.stdout.trim() !== '200', p2.stdout.trim());
  } else check('probe built', false, built.stderr.slice(0, 200));

  say('nothing listens outside the loopback interface');
  const pids = procs.map((p) => p.pid), kids = spawnSync('ps', ['-eo', 'pid,ppid,comm'], { encoding: 'utf8' }).stdout.split('\n').map((l) => l.trim().split(/\s+/)).filter((l) => pids.includes(Number(l[1])) || /witmesh-net/.test(l[2] || '')).map((l) => l[0]);
  const listen = spawnSync('ss', ['-H', '-ltnp'], { encoding: 'utf8' }).stdout.split('\n').filter((l) => [...pids.map(String), ...kids].some((p) => l.includes(`pid=${p},`)) && !/headscale/.test(l));
  const outside = listen.filter((l) => !/\s(127\.0\.0\.1|\[::1\]):\d+\s/.test(l) && !/%lo:/.test(l));
  check('agents and their network components listen on loopback only', listen.length > 0 && outside.length === 0, `${listen.length} listeners` + (outside.length ? '; outside: ' + outside.join(' | ') : ''));

  say('before joining, a device that is only seen gets nothing');
  await A.api('/api/memory', { key: 'user.city', text: 'The user lives in Haifa', scope: 'user', topics: ['personal'] });
  await A.api('/api/memory', { key: 'user.client.acme', text: 'Acme is the main client', scope: 'user', topics: ['clients'] });
  await A.api('/api/memory', { key: 'user.blood', text: 'blood type A+', scope: 'user', topics: ['health'] });
  await A.api('/api/memory', { key: 'user.editor', text: 'The user prefers the Helix editor', scope: 'user', topics: ['preferences'] });
  await A.api('/api/memory', { key: 'pc.gpu', text: 'desk has an RTX 4070', scope: 'device', topics: ['ops'] });
  let chk = await B.api('/api/memory/check', { q: 'city client blood editor RTX' });
  check('laptop (not joined) learns nothing from desk', chk.asked === 0 && chk.adopted === 0, JSON.stringify(chk));

  say('joining: approved on a device that is already in; the authenticator secret is set up');
  const joinB = B.api('/api/mesh/join', { deviceId: (await B.sees('desk')).id });
  const pa = await A.approval('pair'); check('desk asks its user about laptop', pa.peerName === 'laptop'); await A.answer(pa.id);
  check('laptop joined', (await joinB).ok === true);
  const enrol = await A.api('/api/mesh/totp'); check('desk shows an authenticator secret to enrol', /^[A-Z2-7]{32}$/.test(enrol.secret || ''));
  check('a wrong code does not confirm it', (await A.api('/api/mesh/totp/confirm', { code: '000000' })).status === 403);
  check('the right code confirms it', (await A.api('/api/mesh/totp/confirm', { code: totp.codeAt(enrol.secret) })).ok === true);
  const SECRET = enrol.secret, code = () => totp.codeAt(SECRET);
  await until(async () => (await A.api('/api/mesh/refresh', {})).devices.find((d) => d.name === 'laptop')?.trusted, 'desk trusts laptop');
  const joinS = S.api('/api/mesh/join', { deviceId: (await S.sees('desk')).id }); await A.answer((await A.approval('pair')).id); check('box (server) joined desk', (await joinS).ok === true);
  const joinS2 = S.api('/api/mesh/join', { deviceId: (await S.sees('laptop')).id }); await B.answer((await B.approval('pair')).id); check('box joined laptop', (await joinS2).ok === true);
  const declined = C.api('/api/mesh/join', { deviceId: 'd_nope' }); check('the other user\'s device has nobody to join', (await declined).status !== 200);

  say('memory between devices: by role, sensitive only with approval, device knowledge never');
  const chkP = B.api('/api/memory/check', { q: 'city client blood editor RTX' });
  const rel = await B.approval('memory-release');
  const why = Object.fromEntries(rel.items.map((i) => [i.key, i.why]));
  check('laptop (personal) is asked about the client (outside role) and the blood type (sensitive), without their text', why['user.client.acme'] === 'outside-role' && why['user.blood'] === 'sensitive' && !JSON.stringify(rel).includes('Acme') && !JSON.stringify(rel).includes('A+'), JSON.stringify(why));
  let memB = (await B.api('/api/memory')).items;
  check('what fits the role arrived without asking', memB.some((i) => i.key === 'user.city') && memB.some((i) => i.key === 'user.editor') && !memB.some((i) => i.key === 'user.blood'));
  await B.answer(rel.id, 'deny'); chk = await chkP; memB = (await B.api('/api/memory')).items;
  check('declined: the held items did not move', !memB.some((i) => ['user.client.acme', 'user.blood'].includes(i.key)), JSON.stringify(chk));
  const chkP2 = B.api('/api/memory/check', { q: 'city client blood editor RTX' }); await B.answer((await B.approval('memory-release')).id); chk = await chkP2; memB = (await B.api('/api/memory')).items;
  check('approved: they arrived', memB.some((i) => i.key === 'user.client.acme') && memB.some((i) => i.key === 'user.blood'), JSON.stringify(chk));
  check('device knowledge stayed on desk', !memB.some((i) => i.key === 'pc.gpu') && !JSON.stringify(memB).includes('RTX'));
  const city = memB.find((i) => i.key === 'user.city'), cityA = (await A.api('/api/memory')).items.find((i) => i.key === 'user.city');
  check('an item keeps the time and device it was written on', city.deviceName === 'desk' && city.at === cityA.at, `${city.deviceName} ${new Date(city.at).toISOString()}`);
  check('no full sync: desk did not receive laptop\'s memory', (await A.api('/api/memory')).items.length === 5);

  say('a contradiction: the user decides, and both devices update');
  const saved = await B.api('/api/memory', { key: 'user.city', text: 'The user lives in Tel Aviv', scope: 'user', topics: ['personal'] });
  check('laptop notices desk holds a different answer', saved.conflicts === 1);
  check('desk is unchanged until the user decides', (await A.api('/api/memory')).items.find((i) => i.key === 'user.city').text.includes('Haifa'));
  const conflict = (await B.api('/api/memory')).conflicts[0];
  check('the conflict shows both answers with time and device', conflict.mine.text.includes('Tel Aviv') && conflict.theirs.text.includes('Haifa') && conflict.theirs.deviceName === 'desk' && conflict.theirs.at === cityA.at);
  const settled = await B.api('/api/conflict', { id: conflict.id, choice: 'mine' });
  const onA = await until(async () => { const i = (await A.api('/api/memory')).items.find((x) => x.key === 'user.city'); return i.text.includes('Tel Aviv') ? i : null; }, 'desk takes the decision');
  check('both devices now hold the decision, with its time and device', onA.deviceName === 'laptop' && onA.at === settled.item.at && settled.pending.filter((p) => p).length <= 1, `${onA.text} · ${onA.deviceName}`);
  check('the conflict is closed', (await B.api('/api/memory')).conflicts.length === 0);

  say('work on another device: its own model, its own key, its own approval');
  A.script = (m) => ({ text: 'desk did it: ' + m.at(-1).content.slice(0, 40) });
  B.script = (m) => (m.some((x) => x.role === 'tool') ? { text: 'laptop got: ' + lastTool(m) } : { calls: [{ name: 'device_ask', args: { device: 'desk', request: 'count the files in ~/work' } }] });
  const nA = A.model.requests.length, t1 = await B.turn('ask desk to count my work files');
  const pt = await A.approval('peer-task'); check('desk asks its user before taking work from laptop', pt.peerName === 'laptop' && /count the files/.test(pt.text)); await A.answer(pt.id);
  const items1 = await t1.done();
  check('the answer came back to laptop', /laptop got:[\s\S]*desk did it: count the files/.test(items1.at(-1).text), items1.at(-1).text.slice(0, 120));
  check("desk used its own model with its own key", A.model.requests.length > nA && A.model.requests.at(-1).auth === 'Bearer ' + A.apiKey);
  check('what came back from desk reached laptop\'s model as outside content', /OUTSIDE CONTENT \w+ \| device desk/.test(lastTool(B.model.requests.at(-1).body.messages)));
  const grep = (dir, needle) => spawnSync('grep', ['-rl', '--', needle, dir], { encoding: 'utf8' }).stdout.trim();
  check("desk's key is nowhere on laptop, and laptop's nowhere on desk", !grep(B.home, 'desk-PRIVATE-KEY') && !grep(A.home, 'laptop-PRIVATE-KEY'));
  check('keys are not stored in the clear anywhere', !grep(W, 'PRIVATE-KEY-0001').split('\n').filter((f) => f && !f.endsWith('.log')).length);
  const t2 = await B.turn('a private thing: ask desk', { localOnly: true }); const lv = await B.approval('tool');
  check('a local task asks before it leaves the device', lv.reason === 'leaves-device'); await B.answer(lv.id, 'deny'); const items2 = await t2.done();
  check('declined: desk was not asked', /declined/.test(items2.find((i) => i.kind === 'tool_result').text) && (await A.state()).approvals.length === 0);

  say('a server only receives work');
  const st = await S.state();
  S.script = (m, n, b) => ({ text: 'box tools: ' + b.tools.map((t) => t.function.name).filter((t) => /device/.test(t)).join(',') + '.' });
  const t3 = await S.turn('what can you do'); check('the server\'s agent has no tool that asks other devices', (await t3.done()).at(-1).text === 'box tools: .');
  check('the server asks no memory of others', (await S.api('/api/memory/check', { q: 'city' })).asked === 0);
  S.script = () => ({ text: 'box did the job' }); B.script = (m) => (m.some((x) => x.role === 'tool') ? { text: 'laptop got: ' + lastTool(m) } : { calls: [{ name: 'device_ask', args: { device: 'box', request: 'rotate the logs' } }] });
  const t4 = await B.turn('ask box'); check('the server takes work from a joined device (its setting: allowed)', /box did the job/.test((await t4.done()).at(-1).text) && st.config.inbound.tasks === 'allow');

  say('changing permissions with more than one device: a code AND a yes from another device');
  check('the computer password alone is not enough', (await B.api('/api/permissions', { permissions: { mode: 'full' }, auth: { method: 'password', password: PW } })).status === 403);
  check('a wrong code is refused', (await B.api('/api/permissions', { permissions: { mode: 'full' }, auth: { code: '123456' } })).code === 'code');
  let ch = B.api('/api/permissions', { permissions: { mode: 'full' }, auth: { code: code() } }); let ap = await Promise.race([A.approval('peer-approval'), S.approval('peer-approval')]);
  check('another device is asked, and told what changes', /permissions: full/.test(ap.summary) && ap.peerName === 'laptop');
  for (const d of [A, S]) for (const x of (await d.state()).approvals.filter((y) => y.kind === 'peer-approval')) await d.answer(x.id, 'deny');
  check('declined there: nothing changed', (await ch).status === 403 && (await B.state()).config.permissions.mode === 'basic');
  ch = B.api('/api/permissions', { permissions: { mode: 'full' }, auth: { code: code() } }); await A.answer((await A.approval('peer-approval')).id); 
  check('approved there: changed', (await ch).ok === true && (await B.state()).config.permissions.mode === 'full');
  for (const x of (await S.state()).approvals) await S.answer(x.id, 'deny');

  say('a lost device is cut off');
  const lap = (await A.api('/api/mesh/refresh', {})).devices.find((d) => d.name === 'laptop');
  check('cutting off needs the code', (await A.api('/api/mesh/revoke', { deviceId: lap.id, auth: { code: '000000' } })).status === 403);
  const rv = await A.api('/api/mesh/revoke', { deviceId: lap.id, auth: { code: code() } });
  check('desk cut laptop off and told the other joined device', rv.told?.some((t) => t.name === 'box' && t.ok), JSON.stringify(rv.told));
  const after = await B.api('/api/memory/check', { q: 'city client' });
  check('laptop gets nothing from desk or box any more', after.asked === 0, JSON.stringify(after));
  B.script = (m) => (m.some((x) => x.role === 'tool') ? { text: 'laptop got: ' + lastTool(m) } : { calls: [{ name: 'device_ask', args: { device: 'desk', request: 'anything' } }] });
  const t5 = await B.turn('ask desk again'); const r5 = (await t5.done()).find((i) => i.kind === 'tool_result');
  check('and cannot give desk work', r5.isError && (await A.state()).approvals.length === 0, r5.text.slice(0, 100));
  check('laptop is gone from the lists of desk and box', !(await A.api('/api/mesh/refresh', {})).devices.some((d) => d.name === 'laptop') && !(await S.api('/api/mesh/refresh', {})).devices.some((d) => d.name === 'laptop'));
  check('the cut-off device is recorded with its time', (await A.state()).config.security.revoked[0]?.name === 'laptop' && (await S.state()).config.security.revoked[0]?.name === 'laptop');
} catch (e) { check('the run completed', false, e.stack || e.message); for (const n of ['desk', 'laptop', 'box']) try { console.log(`--- ${n} log\n` + fs.readFileSync(path.join(W, n + '.log'), 'utf8').split('\n').slice(-12).join('\n')); } catch {} }
console.log(`\n${results.filter((r) => r.ok).length} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
