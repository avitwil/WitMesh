#!/usr/bin/env node
// The Android app on a running emulator (or a phone on USB with a DEBUG build), end to end. The real app, the real
// Node runtime inside it and the real built-in Tailscale node; only the model is a stand-in and the tailnet is a
// private Headscale on this computer (never a real tailnet).
//   1. the phone alone: the agent's own work on the phone (chat, files, commands, apps, notification, browser, memory,
//      scheduled task, voice, approvals, staying alive)
//   2. with a computer: a WitMesh agent on this computer and the phone find each other and hand each other work
//   3. with a WitBox server: the phone links to it over the tailnet and works with its bots
// Run: node tests/e2e/android.mjs      EDITION=adb|regular|root (default adb) · WITBOX_SRC=<WitBox folder, read only>
//      ONLY=alone,mesh,witbox · KEEP=1 keeps the work folder. Needs: adb, the debug APK built, net/bin built, Headscale.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { sleep } from '../helpers.mjs';

const ROOT = path.resolve(import.meta.dirname, '../..'), GOH = process.env.WITBOX_GO_HOME || path.join(os.homedir(), '.cache/witbox-go');
const SDK = process.env.ANDROID_HOME || path.join(os.homedir(), 'Android/Sdk'), ADB = path.join(SDK, 'platform-tools/adb');
const EDITION = process.env.EDITION || 'adb', PKG = 'net.witmesh.app', ONLY = (process.env.ONLY || 'alone,finger,mesh,witbox').split(',');
const APK = process.env.APK || path.join(ROOT, `android/app/build/outputs/apk/${EDITION}/debug/app-${EDITION}-debug.apk`);
const HEADSCALE = process.env.HEADSCALE || fs.readdirSync(path.join(GOH, 'headscale')).filter((f) => /^headscale_.*linux_amd64$/.test(f)).map((f) => path.join(GOH, 'headscale', f)).pop();
const W = fs.mkdtempSync(path.join(os.homedir(), '.cache/wm-and-')), PORT = Number(process.env.E2E_PORT || 18380), CONTROL = `http://127.0.0.1:${PORT}`, UI = 7717;
const SRC = process.env.WITBOX_SRC || path.join(os.homedir(), 'claude_agent'), WBPORT = PORT + 40, LOGIN = 'owner@example.com';
const procs = [], results = []; let failed = 0;
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok }); if (!ok) failed++; console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${name}${detail ? ' — ' + String(detail).slice(0, 300) : ''}`); return !!ok; };
const note = (name, detail = '') => { results.push({ name, ok: null }); console.log(`  [NOTE] ${name}${detail ? ' — ' + String(detail).slice(0, 300) : ''}`); };
const say = (t) => console.log('\n== ' + t);
const adb = (...a) => execFileSync(ADB, a, { encoding: 'utf8', maxBuffer: 64e6 });
const sh = (c) => adb('shell', c);
const asApp = (c) => adb('shell', `run-as ${PKG} sh -c '${c}'`);
const cleanup = () => { for (const p of procs) try { process.kill(-p.pid, 'SIGKILL'); } catch { try { p.kill('SIGKILL'); } catch {} } try { adb('reverse', '--remove-all'); adb('forward', '--remove-all'); } catch {} if (!process.env.KEEP) fs.rmSync(W, { recursive: true, force: true }); else console.log('kept ' + W); };
process.on('exit', cleanup); process.on('SIGINT', () => process.exit(130));
const bg = (cmd, args, opt = {}) => { const log = fs.openSync(path.join(W, (opt.name || path.basename(cmd)) + '.log'), 'a'); const p = spawn(cmd, args, { stdio: ['ignore', log, log], detached: true, ...opt }); procs.push(p); return p; };
const until = async (fn, what, ms = 60000) => { const t0 = Date.now(); for (;;) { const v = await Promise.resolve().then(fn).catch(() => null); if (v) return v; if (Date.now() - t0 > ms) throw new Error('timed out: ' + what); await sleep(400); } };
const hs = (...a) => execFileSync(HEADSCALE, ['-c', path.join(W, 'headscale.yaml'), ...a], { encoding: 'utf8' });
const section = async (name, fn) => { if (!ONLY.includes(name)) return; try { await fn(); } catch (e) { check(`${name}: the section ran to its end`, false, e.stack || e.message); } };

// ---- a scripted model, one per agent: script(messages) → { text } | { calls: [{ name, args }] }
async function mockModel(get) {
  const srv = http.createServer((req, res) => {
    if (req.url.endsWith('/models')) { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ data: [{ id: 'mock-1' }] })); }
    let raw = ''; req.on('data', (c) => (raw += c)); req.on('end', () => {
      const body = JSON.parse(raw), r = get()(body.messages, body) || { text: 'ok' };
      res.writeHead(200, { 'content-type': 'text/event-stream' }); const send = (o) => res.write(`data: ${JSON.stringify(o)}\n\n`);
      if (r.text) send({ choices: [{ delta: { content: r.text } }] });
      if (r.calls) send({ choices: [{ delta: { tool_calls: r.calls.map((c, i) => ({ index: i, id: 'call_' + Date.now().toString(36) + i, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } })) } }] });
      send({ choices: [{ delta: {}, finish_reason: r.calls ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 5 } }); res.end('data: [DONE]\n\n');
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r)); return { port: srv.address().port, url: `http://127.0.0.1:${srv.address().port}/v1` };
}
const lastTool = (m) => { const t = [...m].reverse().find((x) => x.role === 'tool'); return t ? String(t.content) : ''; };
const lastUser = (m) => { const t = [...m].reverse().find((x) => x.role === 'user'); return t ? (typeof t.content === 'string' ? t.content : (t.content || []).map((p) => p.text || '').join(' ')) : ''; };
// one tool call, then the tool's own words back as the answer (so the test reads what really happened on the phone)
const useTool = (name, args) => (m) => (m[m.length - 1].role === 'tool' ? { text: 'RESULT: ' + lastTool(m) } : { calls: [{ name, args }] });

// ---- what talks to an agent's local door
function client(base, cookie) {
  const api = async (p, body) => { const r = await fetch(base + p, body === undefined ? { headers: { cookie, connection: 'close' } } : { method: 'POST', headers: { cookie, 'content-type': 'application/json', connection: 'close' }, body: JSON.stringify(body) }); return { status: r.status, ...(await r.json().catch(() => ({}))) }; };
  const a = { api, cookie, base, script: () => ({ text: 'ok' }) };
  a.state = () => api('/api/state');
  a.approval = (kind, ms = 30000) => until(async () => (await a.state()).approvals.find((x) => !kind || x.kind === kind), 'approval ' + kind, ms);
  a.answer = (id, decision = 'allow', auth) => api('/api/approval', { id, decision, ...(auth ? { auth } : {}) });
  a.turn = async (text, extra = {}) => { const r = await api('/api/chat', { text, ...extra }); if (!r.conv) throw new Error('chat: ' + JSON.stringify(r)); return { conv: r.conv, done: () => until(async () => { const c = await api('/api/conversation?id=' + r.conv); return c.running === false ? c.items : null; }, 'the turn to end', 120000) }; };
  a.ask = async (text, script, extra) => { a.script = script; const t = await a.turn(text, extra); const items = await t.done(); return a.said(items); };
  a.said = (items) => items.filter((x) => x.kind === 'assistant').map((x) => x.text || '').join('\n') || JSON.stringify(items.slice(-2));
  a.tool = (name, args, text = 'do it') => a.ask(text, useTool(name, args));
  // the same, saying yes to whatever the agent asks on the way
  a.toolYes = async (name, args) => { a.script = useTool(name, args); const t = await a.turn('do it'); let fin = false; const yes = (async () => { while (!fin) { const ap = (await a.state()).approvals[0]; if (ap) await a.answer(ap.id); await sleep(400); } })(); const out = a.said(await t.done().finally(() => { fin = true; })); await yes; return out; };
  return a;
}

// ================================================================================================= the tailnet
say(`a private tailnet (Headscale) on ${CONTROL}`);
fs.writeFileSync(path.join(W, 'headscale.yaml'), `server_url: ${CONTROL}
listen_addr: 127.0.0.1:${PORT}
metrics_listen_addr: 127.0.0.1:${PORT + 1}
grpc_listen_addr: 127.0.0.1:${PORT + 2}
grpc_allow_insecure: true
noise: { private_key_path: ${W}/noise.key }
prefixes: { v4: 100.127.80.0/24, v6: "fd7a:115c:a1e0:80::/64", allocation: sequential }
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
hs('users', 'create', 'owner', '--email', LOGIN);
const OWNER_KEY = JSON.parse(hs('preauthkeys', 'create', '--user', String(JSON.parse(hs('users', 'list', '-o', 'json')).find((u) => u.name === 'owner').id), '--reusable', '-o', 'json')).key;

// ================================================================================================= the phone
say(`the app (${EDITION} edition) on ${adb('shell', 'getprop', 'ro.product.model').trim()}, Android ${adb('shell', 'getprop', 'ro.build.version.release').trim()}`);
const phoneModel = await mockModel(() => P.script);
adb('reverse', `tcp:${PORT}`, `tcp:${PORT}`); adb('reverse', `tcp:${phoneModel.port}`, `tcp:${phoneModel.port}`);
if (!process.env.NO_INSTALL) { const r = spawnSync(ADB, ['install', '-r', '-t', APK], { encoding: 'utf8' }); check('the app installs', /Success/.test(r.stdout), r.stdout + r.stderr); }
sh(`am force-stop ${PKG}`); sh(`pm clear ${PKG}`); sh(`appops set ${PKG} MANAGE_EXTERNAL_STORAGE default`); sh('rm -f /sdcard/Download/witmesh-*');
sh(`pm grant ${PKG} android.permission.POST_NOTIFICATIONS`);
spawnSync(ADB, ['shell', `run-as ${PKG} sh -c 'mkdir -p files && cat > files/test-env.properties'`], { input: `WITMESH_NET_CONTROL_URL=${CONTROL}\nWITMESH_NET_AUTHKEY=${OWNER_KEY}\n` });
const t0 = Date.now(); sh(`am start -n ${PKG}/.MainActivity`);
const uiUrl = await until(() => { const u = asApp('cat files/data/ui.url 2>/dev/null').trim(); return u.startsWith('http://127.0.0.1:') ? u : null; }, 'the agent inside the app to start', 60000);
check('the agent inside the app starts', true, `${((Date.now() - t0) / 1000).toFixed(1)} s after the app opened`);
const uiPort = Number(new URL(uiUrl).port); adb('forward', `tcp:${uiPort}`, `tcp:${uiPort}`);
const P = client(`http://127.0.0.1:${uiPort}`, (await fetch(uiUrl, { redirect: 'manual' })).headers.get('set-cookie').split(';')[0]);
check('the agent\'s door on the phone answers only with its own address (a forwarded port under another number is refused)', await (async () => { adb('forward', 'tcp:7802', `tcp:${uiPort}`); const r = await fetch('http://127.0.0.1:7802/api/state').catch(() => ({ status: 0 })); adb('forward', '--remove', 'tcp:7802'); return r.status === 403; })());
check('first setup', (await P.api('/api/setup', { role: 'personal', permissions: { mode: 'basic' }, lang: 'en' })).ok);
let st = await P.state();
check('the agent runs on Node 24 inside the app', /^24\./.test(st.platform.node || ''), 'Node ' + st.platform.node);
check('it knows it is a phone, which edition, and starts at the regular-user level', st.platform.os === 'android' && st.platform.edition === EDITION && st.config.permissions.custom.osLevel === 'user', JSON.stringify({ os: st.platform.os, edition: st.platform.edition, levels: st.levels }));
check('permission changes are by fingerprint only (no computer password on a phone)', st.authMethods.password === false && st.authMethods.biometric === true);
{ const c = st.catalog, cc = c.find((x) => x.id === 'claude-code'), cg = c.find((x) => x.id === 'chatgpt'), plan = c.find((x) => x.id === 'chatgpt-plan');
  check('Claude Code and the vendors\' computer programs are offered only through a linked WitBox server', cc.viaServer && cg.viaServer && (await P.api('/api/provider/connect', { id: 'claude-code' })).status === 400);
  check('the ChatGPT plan sign-in, API keys and local models are offered on the phone itself', plan?.signin && !plan.viaServer && c.some((x) => x.id === 'anthropic' && !x.viaServer) && c.some((x) => x.id === 'xai') && c.some((x) => x.local)); }
const conn = await P.api('/api/provider/connect', { id: 'custom', baseUrl: phoneModel.url, model: 'mock-1' });
check('a model connects (a stand-in model server reached from the phone)', conn.status === 200 && conn.model === 'mock-1', JSON.stringify(conn));

await section('alone', async () => {
  say('the phone alone');
  check('chat: a question gets its answer', /hello from the phone/.test(await P.ask('hi', () => ({ text: 'hello from the phone' }))));
  const who = await P.tool('run_command', { command: 'echo shell-ok; id -u; getprop ro.build.version.sdk' });
  check('a command runs in the phone\'s own shell, as the app\'s user (not root)', /shell-ok/.test(who) && !/\n0\n/.test(who), who.replace(/\s+/g, ' '));
  // files: the app's own folder always; the phone's shared storage only once Android's "all files" permission is given
  const mine = `${st.platform.home}/Download/witmesh-e2e.txt`;
  sh('echo "a file of another app" > /sdcard/Download/witmesh-other.txt');
  const denied = await P.tool('file_read', { path: `${st.platform.home}/Download/witmesh-other.txt` });
  check('without Android\'s "all files" permission the agent cannot read files that are not its own, and says so', /ERROR/i.test(denied) && !/a file of another app/.test(denied), denied);
  sh(`appops set ${PKG} MANAGE_EXTERNAL_STORAGE allow`);
  check('the phone section sees the permission once it is given', (await until(async () => { const a = await P.api('/api/android/state'); return a.allFiles ? a : null; }, 'allFiles', 15000)).allFiles === true);
  const wrote = await P.tool('file_write', { path: mine, content: 'written by the agent on the phone\n' });
  check('with it: a file is written to the phone\'s Download folder', /RESULT/.test(wrote) && sh(`cat /sdcard/Download/witmesh-e2e.txt`).includes('written by the agent'), wrote);
  check('… read back', /written by the agent on the phone/.test(await P.tool('file_read', { path: mine })));
  check('… and now a file of another app is read too', /a file of another app/.test(await P.tool('file_read', { path: `${st.platform.home}/Download/witmesh-other.txt` })));
  check('… listed', /witmesh-e2e\.txt/.test(await P.tool('file_list', { path: `${st.platform.home}/Download` })));
  check('… found by search', /witmesh-e2e\.txt/.test(await P.tool('file_search', { path: `${st.platform.home}/Download`, query: 'witmesh-e2e' })));
  // deleting asks first (basic permissions), and goes to the agent's own trash
  P.script = useTool('file_delete', { path: mine }); const del = await P.turn('delete it');
  const ap = await P.approval(); check('deleting a file asks first', !!ap, ap.kind);
  await P.answer(ap.id, 'allow'); const delOut = P.said(await del.done());
  check('after the yes the file is gone from Download and kept in the agent\'s trash', !sh('ls /sdcard/Download/').split(/\s+/).includes('witmesh-e2e.txt') && /trash/i.test(delOut) && asApp('ls -R files/data/trash 2>/dev/null').includes('witmesh-e2e.txt'), delOut);
  // apps
  const apps = await P.tool('apps_list', { query: '' });
  check('the apps on the phone are listed', /Settings/i.test(apps) && /Chrome|Clock|Calendar|Files/i.test(apps), apps.slice(0, 160));
  const opened = await P.tool('app_open', { target: 'Settings' });
  await sleep(2500); const top = sh('dumpsys activity activities | grep -m1 -E "topResumedActivity|mResumedActivity"');
  check('an app is opened on the phone', /com\.android\.settings/.test(top), opened.slice(0, 120) + ' | ' + top.trim().slice(0, 120));
  sh(`am start -n ${PKG}/.MainActivity`); await sleep(1500);
  const notif = await P.tool('notify', { title: 'WitMesh e2e', text: 'the task is done 4471' });
  check('a notification is shown on the phone', /4471/.test(sh('dumpsys notification --noredact | grep -m3 -i "4471" || true')), notif.slice(0, 120));
  // the agent's browser
  const pg = await P.tool('browser_open', { url: 'https://example.com' });
  if (/ERR_NAME_NOT_RESOLVED|ERR_INTERNET_DISCONNECTED|ERR_ADDRESS_UNREACHABLE|ERR_TIMED_OUT|ERR_CONNECTION/i.test(pg)) note('the agent\'s browser on a web page', 'the emulator has no internet access now: ' + pg.slice(0, 120));
  else {
    check('the agent\'s browser opens a web page on the phone', /Example Domain/i.test(pg), pg.slice(0, 200));
    check('… and reads it', /Example Domain/i.test(await P.tool('browser_read', {})));
  }
  const self = await P.tool('browser_open', { url: uiUrl });
  check('the agent\'s browser never opens the phone itself (its own door stays closed to it)', !/set-cookie|WitMesh/i.test(self.replace(/RESULT: /, '')) || /does not open|not allowed|blocked|refus/i.test(self), self.slice(0, 200));
  // memory and a scheduled task
  await P.tool('memory_save', { key: 'user.tea', text: 'The owner\'s favourite tea is jasmine', scope: 'user', topics: ['preferences'] });
  check('memory: a fact is kept on the phone and found again', /jasmine/.test(await P.tool('memory_search', { query: 'favourite tea', local: true })));
  const due = new Date(Date.now() + 70000); const sched = await P.tool('task_schedule', { name: 'e2e reminder', prompt: 'say the word pineapple', schedule: { type: 'interval', minutes: 720 } });
  const rl = (await P.api('/api/routines')).list;
  check('a scheduled task is saved on the phone', rl.length === 1, sched.slice(0, 200));
  if (rl[0]) { P.script = () => ({ text: 'pineapple' }); await P.api('/api/routines/run', { id: rl[0].id }); const ran = await until(async () => { const l = (await P.api('/api/routines')).list[0]; return l && l.last ? l : null; }, 'the task to run', 30000).catch(() => null); check('… and runs', !!ran, JSON.stringify(ran || rl[0]).slice(0, 200)); }
  // the tools a level opens
  const names = (await P.state()).tools.map((t) => t.name);
  check('the desktop screen tool is not offered on a phone; the phone\'s own tools are', !names.includes('computer_use') && names.includes('apps_list') && names.includes('notify'));
  if (EDITION === 'regular') check('the regular edition has no screen control and no phone-data tools', !names.includes('screen_act') && !names.includes('phone'));
  else {
    const no = await P.tool('screen_read', {});
    check('screen control is not used at the regular-user level', /RESULT: .*(level|permission|not available|unknown tool|not allowed|no tool)/i.test(no) || !/RESULT/.test(no), no.slice(0, 200));
  }
  // voice: the phone's own speech engines, through the app
  const head = { cookie: P.cookie, 'content-type': 'application/json' };
  sh(`pm grant ${PKG} android.permission.RECORD_AUDIO`);
  const tts = await fetch(P.base + '/api/tts', { method: 'POST', headers: head, body: JSON.stringify({ text: 'Hello, this is the phone speaking.' }) }).catch((e) => ({ ok: false, statusText: e.message }));
  const wav = tts.ok ? Buffer.from(await tts.arrayBuffer()) : null;
  check('speech: the phone\'s own voice reads a sentence (a WAV comes back)', !!wav && wav.length > 4000 && wav.subarray(0, 4).toString() === 'RIFF', wav ? wav.length + ' bytes' : tts.status + ' ' + (tts.statusText || await tts.text?.().catch(() => '')));
  if (wav) {
    const r = await fetch(P.base + '/api/voice/stt?lang=en', { method: 'POST', headers: { cookie: P.cookie, 'content-type': 'audio/wav' }, body: wav }).catch((e) => ({ ok: false, statusText: e.message }));
    const j = r.ok ? await r.json() : { error: (await r.text?.().catch(() => '')) || r.statusText };
    if (/hello|phone|speaking/i.test(j.text || '')) check('speech: the phone\'s speech recognition understands a recorded sentence', true, j.text);
    else note('speech recognition from a recording', 'this emulator image gave: ' + JSON.stringify(j).slice(0, 200));
  }
  // staying alive: the window is put away and the agent is killed; the app's service keeps it and brings it back
  sh('input keyevent KEYCODE_HOME'); await sleep(2000);
  check('with the app in the background the agent goes on answering', /still here/.test(await P.ask('are you there', () => ({ text: 'still here' }))));
  const pid = sh('pidof libwitmeshnode.so || true').trim(); if (pid) asApp(`kill -9 ${pid.split(' ')[0]}`);
  const back = await until(async () => { const n = sh('pidof libwitmeshnode.so || true').trim(); return n && n !== pid && (await fetch(P.base + '/api/state', { headers: { cookie: P.cookie } }).catch(() => ({ status: 0 }))).status ? n : null; }, 'the agent to come back', 40000).catch(() => null);
  check('an agent that was killed is started again by the app\'s service', !!back, `pid ${pid} → ${back}`);
});

// ================================================================================================= fingerprint and the higher level
// Needs a finger enrolled on the emulator (Settings → Security; `adb emu finger touch 1` plays it). Without one: a note.
await section('finger', async () => {
  say('permission changes by fingerprint, and what the higher level opens');
  const dev = (await P.api('/api/android/state')).device;
  if (!dev.biometric) return note('fingerprint approval', 'no finger is enrolled on this device, so Android cannot ask for one');
  sh(`am start -n ${PKG}/.MainActivity`); await sleep(1500);
  const finger = (n) => { spawnSync(ADB, ['emu', 'finger', 'touch', String(n)]); spawnSync('sleep', ['0.6']); spawnSync(ADB, ['emu', 'finger', 'release']); }; // the emulator's finger stays on the sensor until it is lifted
  const change = () => P.api('/api/permissions', { permissions: { mode: 'custom', custom: { osLevel: 'admin' } }, auth: { method: 'biometric' } });
  if (EDITION === 'regular') { const r0 = await change(); return check('the regular edition has no higher level: the request is refused before anything is asked', r0.status === 403 && r0.code === 'level' && (await P.state()).config.permissions.custom.osLevel === 'user', JSON.stringify(r0).slice(0, 160)); }
  let req = change(); await sleep(3000);
  check('a permission change brings up Android\'s own fingerprint prompt', /BiometricPrompt|AuthActivity|biometric/i.test(sh('dumpsys window | grep -E "mCurrentFocus|mFocusedApp" || true') + sh('dumpsys activity activities | grep -m2 -i "AuthActivity" || true')));
  sh('input keyevent KEYCODE_BACK'); let r = await req;
  check('cancelled: nothing changes', r.status !== 200 && (await P.state()).config.permissions.custom.osLevel === 'user', JSON.stringify(r).slice(0, 120));
  req = change(); await sleep(3500); finger(2); await sleep(3500);
  check('a finger that is not enrolled is refused (the prompt stays, nothing changes)', (await P.state()).config.permissions.custom.osLevel === 'user');
  finger(1); r = await req;
  check('the enrolled finger approves it: the agent is at the higher level', r.ok === true && (await P.state()).config.permissions.custom.osLevel === 'admin', JSON.stringify(r).slice(0, 160));
  // the screen: Android's accessibility service of the app, switched on by the user (here: by adb, as the ADB edition's instructions say)
  let no = await P.tool('screen_read', {});
  check('until the user switches on the app\'s screen service, the screen tools say so', /ERROR/.test(no) && /accessib|service|switch/i.test(no), no.slice(0, 200));
  sh(`settings put secure enabled_accessibility_services ${PKG}/${PKG}.ControlService`); sh('settings put secure accessibility_enabled 1');
  await until(async () => (await P.api('/api/android/state')).accessibility, 'the screen service', 20000);
  sh('am start -a android.settings.SETTINGS'); await sleep(2500);
  const scr = await P.tool('screen_read', {});
  check('the agent reads the screen of another app', /Network|Connected devices|Apps|Battery|Search/i.test(scr), scr.replace(/\s+/g, ' ').slice(0, 200));
  P.script = useTool('screen_act', { action: 'tap_text', text: 'Battery' }); const tt = await P.turn('open battery'); const ap = await P.approval(undefined, 6000).catch(() => null); if (ap) await P.answer(ap.id); await tt.done(); await sleep(2000);
  const scr2 = await P.tool('screen_read', {});
  check('… and acts on it like a finger (a tap by the text of a control)' + (ap ? ', after asking' : ''), /Battery usage|Battery Saver|Battery percentage/i.test(scr2), scr2.replace(/\s+/g, ' ').slice(0, 200));
  await P.toolYes('screen_act', { action: 'key', key: 'home' });
  // the phone's data: off until the user switches a tool on (fingerprint) and Android's own permission is given
  const off = await P.tool('phone', { action: 'contacts' });
  check('the phone\'s data is closed until its tool is switched on', /ERROR/.test(off), off.slice(0, 160));
  sh(`am start -n ${PKG}/.MainActivity`); await sleep(1500);
  const tool = P.api('/api/android/tool', { name: 'contacts', on: true, auth: { method: 'biometric' } }); await sleep(3000); finger(1); const tr = await tool;
  check('switching a phone tool on asks for the fingerprint', tr.status === 200, JSON.stringify(tr).slice(0, 160));
  sh(`pm grant ${PKG} android.permission.READ_CONTACTS`);
  sh('content insert --uri content://com.android.contacts/raw_contacts --bind account_type:n: --bind account_name:n:'); const rid = (sh('content query --uri content://com.android.contacts/raw_contacts --projection _id').match(/_id=(\d+)/g) || []).pop()?.slice(4);
  if (rid) { sh(`content insert --uri content://com.android.contacts/data --bind raw_contact_id:i:${rid} --bind mimetype:s:vnd.android.cursor.item/name --bind data1:s:"Dana Example"`); sh(`content insert --uri content://com.android.contacts/data --bind raw_contact_id:i:${rid} --bind mimetype:s:vnd.android.cursor.item/phone_v2 --bind data1:s:0500000000`); }
  const con = await P.tool('phone', { action: 'contacts', query: 'Dana' });
  check('with the tool on and Android\'s permission given, the agent reads the contacts', /Dana Example/.test(con), con.replace(/\s+/g, ' ').slice(0, 200));
  const sms = await P.tool('phone', { action: 'sms_list' });
  check('a phone tool that was not switched on stays closed', /ERROR/.test(sms), sms.slice(0, 160));
  if (EDITION === 'root') { const rooted = (await P.api('/api/android/state')).rooted; note('root level', rooted ? 'this device is rooted: the root level can be tried' : 'this emulator image is not rooted for apps: the root level itself needs a rooted phone'); }
});

// ================================================================================================= with a computer
let D = null, wbUp = null;
const PW = 'the computer password';
async function witboxServer() {
  if (wbUp) return wbUp;
  const DATA = path.join(W, 'wb-data'), HOME = path.join(W, 'wb-home'); fs.mkdirSync(DATA, { recursive: true }); fs.mkdirSync(HOME, { recursive: true });
  // NET_MODE=builtin with no network program: the test server then never looks at this computer's real Tailscale and advertises no address of its own
  fs.writeFileSync(path.join(DATA, 'config.env'), 'PC_BACKEND=containers\nWITBOX_LANG=en\nNET_MODE=builtin\nNET_BIN=/nonexistent\n');
  fs.writeFileSync(path.join(DATA, 'state.json'), JSON.stringify({ bots: [{ id: 'botA', name: 'A' }], settings: { language: 'en', allowedLogins: [LOGIN] } }));
  // the test server must not see this computer's real Tailscale (it would advertise the real address): a `tailscale` that answers nothing stands first on its PATH
  fs.mkdirSync(path.join(W, 'nobin'), { recursive: true }); fs.writeFileSync(path.join(W, 'nobin', 'tailscale'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  bg(process.execPath, ['--import', path.join(SRC, 'tests/helpers/fake-pc-register.mjs'), 'index.mjs'], { name: 'witbox', cwd: path.join(SRC, 'server'), env: { ...process.env, PATH: path.join(W, 'nobin') + ':' + process.env.PATH, HOME, XDG_CONFIG_HOME: path.join(HOME, '.config'), WITBOX_DATA: DATA, PORT: String(WBPORT), WITBOX_DEV: '1', WITBOX_NO_SCHEDULER: '1', WITBOX_DESK_PORT: String(WBPORT + 1) } });
  const BASE = `http://127.0.0.1:${WBPORT}`, owner = { 'x-forwarded-for': '100.64.0.5', 'x-forwarded-proto': 'https', 'tailscale-user-login': LOGIN, 'X-CB': '1' };
  const wb = async (p, method = 'GET', body) => { const r = await fetch(BASE + p, { method, headers: { ...owner, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, json: await r.json().catch(() => null) }; };
  await until(async () => (await fetch(BASE + '/api/state')).status === 200, 'the WitBox server to start', 40000);
  return (wbUp = { wb, HOME, version: (await wb('/api/state')).json?.version || '' });
}
async function desk() {
  if (D) return D;
  const home = path.join(W, 'desk'), port = PORT + 10, xdg = wbUp ? { XDG_CONFIG_HOME: path.join(wbUp.HOME, '.config') } : {};
  const env = { ...process.env, ...xdg, WITMESH_HOME: home, WITMESH_NET_CONTROL_URL: CONTROL, WITMESH_NET_AUTHKEY: OWNER_KEY, WITMESH_TEST_OSAUTH: PW };
  if (!fs.existsSync(home)) { const r = spawnSync(process.execPath, [path.join(ROOT, 'bin/witmesh.mjs'), 'setup', '--role', 'work', '--kind', 'desktop', '--name', 'desk', '--lang', 'en', '--mesh'], { env, encoding: 'utf8' }); if (r.status) throw new Error(r.stderr); }
  try { fs.unlinkSync(path.join(home, 'ui.url')); } catch {}
  bg(process.execPath, [path.join(ROOT, 'bin/witmesh.mjs'), 'start', '--port', String(port)], { env, name: 'desk' });
  const url = await until(() => fs.readFileSync(path.join(home, 'ui.url'), 'utf8'), 'desk start');
  D = client(`http://127.0.0.1:${port}`, (await fetch(url, { redirect: 'manual' })).headers.get('set-cookie').split(';')[0]);
  const m = await mockModel(() => D.script);
  await D.api('/api/provider/disconnect', {});
  const c = await D.api('/api/provider/connect', { id: 'custom', baseUrl: m.url, model: 'mock-1' }); if (c.status !== 200) throw new Error('desk model: ' + JSON.stringify(c));
  return D;
}
const sees = (a, other, ms = 90000) => until(async () => { const r = await a.api('/api/mesh/refresh', {}); return r.devices?.find((d) => d.name === other && d.online); }, `to see ${other}`, ms);
const phoneName = () => P.state().then((s) => s.config.device.name);
async function phoneOnTailnet() {
  if ((await P.state()).mesh.state !== 'running') await P.api('/api/mesh/enable', { on: true });
  return until(async () => { const s = await P.state(); return s.mesh.state === 'running' ? s.mesh : null; }, 'the phone\'s built-in Tailscale to connect', 120000);
}

if (ONLY.includes('witbox')) await witboxServer().catch((e) => check('the WitBox server starts (from ' + SRC + ')', false, e.message));

await section('mesh', async () => {
  say('the phone and a computer, through the built-in Tailscale (same account)');
  const t1 = Date.now(), mp = await phoneOnTailnet();
  check('the phone\'s built-in Tailscale node connects (no Tailscale app on the phone)', mp.self.name.startsWith('witmesh-') && !sh('pm list packages').includes('com.tailscale.ipn'), `${mp.self.name} ${mp.self.ips?.[0]} in ${((Date.now() - t1) / 1000).toFixed(0)} s`);
  await desk(); const name = await phoneName();
  const dOnP = await sees(P, 'desk'), pOnD = await sees(D, name);
  check('the phone and the computer find each other', dOnP.os === 'linux' && pOnD.os === 'android', `${dOnP.name} (${dOnP.os}) ↔ ${pOnD.name} (${pOnD.os})`);
  await D.api('/api/memory', { key: 'user.city', text: 'The user lives in Haifa', scope: 'user', topics: ['personal'] });
  let chk = await P.api('/api/memory/check', { q: 'city' });
  check('before joining the phone learns nothing from the computer', chk.asked === 0 && chk.adopted === 0, JSON.stringify(chk));
  const join = P.api('/api/mesh/join', { deviceId: dOnP.id }); const pa = await D.approval('pair');
  check('the computer asks its user about the phone', pa.peerName === name, pa.peerName); await D.answer(pa.id);
  check('the phone joined', (await join).ok === true);
  chk = await P.api('/api/memory/check', { q: 'city' });
  check('memory: what fits the phone\'s role arrives from the computer when asked', chk.adopted >= 1 && (await P.api('/api/memory')).items.some((i) => i.key === 'user.city' && i.deviceName === 'desk'), JSON.stringify(chk));
  // work handed over, both ways
  D.script = (m) => ({ text: 'desk did it: ' + String(m.at(-1).content).slice(0, 40) });
  P.script = (m) => (m.some((x) => x.role === 'tool') ? { text: 'phone got: ' + lastTool(m) } : { calls: [{ name: 'device_ask', args: { device: 'desk', request: 'count the files in ~/work' } }] });
  const tp = await P.turn('ask desk to count my work files'); const pt = await D.approval('peer-task');
  check('the computer asks its user before taking work from the phone', pt.peerName === name && /count the files/.test(pt.text)); await D.answer(pt.id);
  const got = P.said(await tp.done());
  check('phone → computer: the computer does the work with its own model and the answer comes back to the phone', /phone got:[\s\S]*desk did it: count the files/.test(got), got.slice(0, 160));
  P.script = (m) => ({ text: 'the phone did it: ' + lastUser(m).slice(0, 40) });
  D.script = (m) => (m.some((x) => x.role === 'tool') ? { text: 'desk got: ' + lastTool(m) } : { calls: [{ name: 'device_ask', args: { device: name, request: 'what is the battery level' } }] });
  const td = await D.turn('ask the phone for its battery level'); const pt2 = await P.approval('peer-task');
  check('the phone asks its user before taking work from the computer', pt2.peerName === 'desk' && /battery/.test(pt2.text)); await P.answer(pt2.id);
  const got2 = D.said(await td.done());
  check('computer → phone: the phone does the work and the answer goes back', /desk got:[\s\S]*the phone did it/.test(got2), got2.slice(0, 160));
  // the phone works when the computer is off
  sh('input keyevent KEYCODE_HOME'); process.kill(-procs.find((p) => p.spawnargs.includes('start') && p.spawnargs.some((x) => String(x).endsWith('witmesh.mjs'))).pid, 'SIGKILL'); D = null; await sleep(1500);
  check('with the computer off, the agent on the phone goes on working by itself', /on my own/.test(await P.ask('still working?', () => ({ text: 'on my own' }))));
  sh(`am start -n ${PKG}/.MainActivity`);
});

// ================================================================================================= with a WitBox server
await section('witbox', async () => {
  say('the phone and a WitBox server, over the tailnet');
  const { wb, version } = await witboxServer(); await phoneOnTailnet();
  const H = { GOROOT: path.join(GOH, 'go'), GOPATH: path.join(GOH, 'gopath'), GOCACHE: path.join(GOH, 'gocache'), GOMODCACHE: path.join(GOH, 'gomodcache'), GOTOOLCHAIN: 'local', CGO_ENABLED: '0', GOFLAGS: '-mod=mod', GOPROXY: 'off', PATH: path.join(GOH, 'go/bin') + ':' + process.env.PATH };
  const b = spawnSync('go', ['build', '-o', path.join(W, 'front'), './e2e/front'], { cwd: path.join(ROOT, 'net'), env: { ...process.env, ...H }, encoding: 'utf8' }); if (b.status) throw new Error('front: ' + b.stderr);
  bg(path.join(W, 'front'), ['--dir', path.join(W, 'front-state'), '--control-url', CONTROL, '--backend', `http://127.0.0.1:${WBPORT}`], { name: 'front', env: { ...process.env, FRONT_AUTHKEY: OWNER_KEY } });
  const ip = await until(() => (fs.readFileSync(path.join(W, 'front.log'), 'utf8').match(/^up (\S+)/m) || [])[1], 'the server\'s tailnet address', 90000);
  check(`a WitBox server ${version} is on the tailnet`, !!ip, ip);
  await until(async () => (await P.api('/api/mesh/refresh', {})).mesh?.state === 'running', 'phone tailnet');
  const name = await phoneName();
  const asked = await until(async () => { const r = await P.api('/api/witbox/link', { url: 'http://' + ip }); return r.status === 200 ? r : r.status === 409 ? r : null; }, 'the phone to reach the server', 90000);
  check('the phone reaches the server through its own built-in Tailscale and asks to link', asked.state === 'waiting' || asked.state === 'approved', JSON.stringify(asked));
  const dev = await until(async () => (await wb('/api/mesh')).json.devices.find((d) => d.name === name), 'the request to show in WitBox');
  check('WitBox shows the request and waits for its owner (nothing is linked before the yes)', dev.state === 'waiting' && (await P.api('/api/witbox')).linked === false, dev.state);
  const ok = await wb(`/api/mesh/devices/${dev.id}/approve`, 'POST', {});
  const bot = ok.json?.botId; check('the owner approves in WitBox', ok.status === 200 && !!bot, JSON.stringify(ok.json).slice(0, 160));
  const linked = await until(async () => { const w = await P.api('/api/witbox'); return w.linked && w.state === 'online' ? w : null; }, 'the phone to be linked and online', 60000).catch(async (e) => { throw new Error(e.message + ' ' + JSON.stringify(await P.api('/api/witbox')) + ' ' + JSON.stringify((await wb('/api/mesh')).json.devices)); });
  check('the phone is linked and shows in WitBox as one more bot, as a phone', linked.linked && (await wb('/api/mesh')).json.devices.find((d) => d.id === dev.id)?.os === 'android', linked.name);
  // the owner writes to the phone's bot in WitBox; the agent on the phone answers
  const chat = async () => (await wb(`/api/bots/${bot}/messages`)).json.messages, textOf = (m) => (m?.blocks || []).filter((x) => x.type === 'text').map((x) => x.text).join('\n');
  P.script = () => ({ text: 'Answered on the phone.' }); await wb(`/api/bots/${bot}/messages`, 'POST', { text: 'where are you?' });
  const pt = await P.approval('peer-task', 20000).catch(() => null); if (pt) await P.answer(pt.id);
  check('work from WitBox waits for a yes on the phone (the phone\'s own rule for work from outside)', !!pt, pt?.kind);
  await until(async () => textOf((await chat()).at(-1)) === 'Answered on the phone.', 'the answer in WitBox', 60000);
  check('a message written in WitBox is answered by the agent on the phone', true);
  check('… and it is one conversation, also on the phone', (await P.api('/api/conversation?id=peer_witbox')).items.some((i) => i.kind === 'user' && /where are you/.test(i.text)));
  // the team: a computer agent on the server's machine is another bot; the phone hands it work through the server
  await desk(); const dw = await until(async () => { const w = await D.api('/api/witbox'); if (w.offer) await D.api('/api/witbox/link', {}); return w.linked && w.state === 'online' ? w : null; }, 'the computer agent to link to WitBox', 60000);
  check('a computer agent next to the server is linked too (the work the phone cannot do runs there)', dw.linked);
  await D.api('/api/permissions', { inbound: { memory: true, tasks: 'allow' }, auth: { method: 'password', password: PW } });
  const team = await P.tool('bots_list', {});
  check('from the phone the agent sees the server\'s bots', /desk/.test(team) && /\bA\b/.test(team), team.slice(0, 240));
  D.script = (m) => ({ text: 'done on the computer: 42 files' });
  P.script = (m) => (m.some((x) => x.role === 'tool') ? { text: 'phone heard: ' + lastTool(m) } : { calls: [{ name: 'bot_ask', args: { bot: 'desk', message: 'count the files in the project' } }] });
  const t = await P.turn('have the computer count the project files');
  // each side keeps its own rule: the phone may ask before sending work out, the computer may ask before taking it
  let fin = false; const answering = (async () => { while (!fin) { for (const x of [P, D]) { const ap = (await x.state()).approvals[0]; if (ap) await x.answer(ap.id); } await sleep(500); } })();
  const heard = P.said(await t.done().finally(() => { fin = true; })); await answering;
  check('phone → WitBox → a bot there: the work is done on the server\'s side and the answer returns to the phone', /phone heard:[\s\S]*42 files/.test(heard), heard.slice(0, 200));
  // the server goes away: the phone goes on alone; unlink
  check('unlinking from the phone', (await P.api('/api/witbox/leave', {})).ok === true && (await P.api('/api/witbox')).linked === false);
  check('after unlinking the agent on the phone still works by itself', /alone/.test(await P.ask('ok?', () => ({ text: 'alone' }))));
});

console.log(`\n${results.filter((r) => r.ok).length} passed, ${failed} failed, ${results.filter((r) => r.ok === null).length} notes`);
process.exit(failed ? 1 : 0);
