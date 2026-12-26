// The agent on a phone: the same core, with the app around it doing what only an app can do on Android. The app is
// played here by tests/mock-android-bridge.mjs (the ADB edition); the real one is checked on the emulator.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { scratch, sleep } from './helpers.mjs';
import { startBridge } from './mock-android-bridge.mjs';

const dir = scratch('android');
const br = await startBridge({ edition: 'adb' }); Object.assign(process.env, br.env);
const { boot } = await import('../core/server.mjs');
const plat = await import('../core/platform.mjs'), tools = await import('../core/tools/index.mjs'), store = await import('../core/store.mjs');
const s = await boot({ uiPort: 0 }), base = `http://127.0.0.1:${s.uiPort}`;
const cookie = (await fetch(s.url, { redirect: 'manual' })).headers.get('set-cookie').split(';')[0];
const api = async (p, body) => { const r = await fetch(base + p, body === undefined ? { headers: { cookie } } : { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(body) }); const j = await r.json().catch(() => ({})); return r.ok ? j : { ...j, status: r.status }; };
after(() => { s.app.close(); s.door.close(); br.close(); setTimeout(() => process.exit(0), 50).unref(); });
const ctx = { signal: new AbortController().signal };
const run = (name, args) => tools.toolByName(name).handler(args, ctx);

test('the device is a phone, named after its model, and starts at the regular-user level', async () => {
  assert.equal((await api('/api/setup', { role: 'personal', permissions: { mode: 'basic' }, lang: 'en' })).ok, true);
  const st = await api('/api/state');
  assert.equal(st.platform.os, 'android'); assert.equal(st.platform.edition, 'adb'); assert.equal(st.config.device.name, 'Pixel Test 9'); assert.equal(st.config.device.os, 'android');
  assert.deepEqual(st.authMethods, { password: false, biometric: true });
  assert.deepEqual(st.levels, { user: true, admin: true, root: false }); // the ADB edition: no root level
  assert.equal(st.voice.local, true); assert.equal(st.voice.voices[0].id, 'phone');
});

test('the tools of a phone: its own ones are there, the desktop screen tool is not, and screen control waits for a higher level', async () => {
  const names = tools.available();
  for (const n of ['file_read', 'run_command', 'app_open', 'apps_list', 'notify', 'browser_open', 'memory_save']) assert.ok(names.includes(n), n);
  for (const n of ['computer_use', 'screen_read', 'screen_act', 'phone']) assert.ok(!names.includes(n), n + ' must not be offered at the user level');
  const shown = (await api('/api/state')).tools.map((t) => t.name);
  assert.ok(shown.includes('screen_act') && !shown.includes('computer_use'));
});

test('changing permissions asks Android for the fingerprint; a refused finger changes nothing', async () => {
  br.phone.fingerprint = false;
  const no = await api('/api/permissions', { permissions: { mode: 'custom', custom: { osLevel: 'admin' } }, auth: { method: 'biometric' } });
  assert.ok(no.status >= 400); assert.equal(store.config.permissions.mode, 'basic');
  br.phone.fingerprint = true;
  const yes = await api('/api/permissions', { permissions: { mode: 'custom', custom: { osLevel: 'admin' } }, auth: { method: 'biometric' } });
  assert.equal(yes.status, undefined, JSON.stringify(yes)); assert.equal(store.config.permissions.custom.osLevel, 'admin');
  assert.ok(br.phone.calls.some((c) => c.action === 'auth'));
  for (const n of ['screen_read', 'screen_act', 'phone']) assert.ok(tools.available().includes(n), n);
  const root = await api('/api/permissions', { permissions: { mode: 'custom', custom: { osLevel: 'root' } }, auth: { method: 'biometric' } });
  assert.ok(root.status >= 400 || store.config.permissions.custom.osLevel !== 'root', 'root is not a level of the ADB edition');
});

test('the phone section: state, the way to Android\'s switches, and a phone tool is switched on only after the fingerprint', async () => {
  let st = await api('/api/android/state');
  assert.equal(st.accessibility, false); assert.equal(st.tools.sms.on, false); assert.equal(st.device.model, 'Pixel Test 9');
  await api('/api/android/grant', { what: 'accessibility' }); await api('/api/android/grant', { what: 'allFiles' });
  st = await api('/api/android/state'); assert.equal(st.accessibility, true); assert.equal(st.allFiles, true);
  br.phone.fingerprint = false; const n0 = br.phone.calls.filter((c) => c.action === 'auth').length;
  const bare = await api('/api/android/tool', { name: 'sms', on: true }); assert.ok(bare.status >= 400, 'no fingerprint, no tool');
  assert.equal(br.phone.calls.filter((c) => c.action === 'auth').length, n0 + 1, 'Android was asked');
  assert.equal((await api('/api/android/state')).tools.sms.on, false);
  br.phone.fingerprint = true;
  await api('/api/android/tool', { name: 'sms', on: true, auth: { method: 'biometric' } });
  assert.equal((await api('/api/android/state')).tools.sms.on, true);
  await api('/api/android/tool', { name: 'sms', on: false }); assert.equal((await api('/api/android/state')).tools.sms.on, false); // off needs nobody's yes
  br.phone.fingerprint = false;
  const codes = await api('/api/android/tool', { name: 'hide_codes', on: false }); assert.ok(codes.status >= 400, 'showing codes to the agent is a permission too');
  br.phone.fingerprint = true;
});

test('apps, the screen, the phone\'s data and notifications go through the app', async () => {
  assert.match(await run('apps_list', { query: 'calc' }), /Calculator\tcom\.example\.calc/);
  assert.equal(await run('app_open', { target: 'Calculator' }), 'opened Calculator');
  await assert.rejects(run('app_open', { target: 'nothing' }), /no app called/);
  br.phone.foreground = false; br.phone.state.overlay = false;
  await assert.rejects(run('app_open', { target: 'Maps' }), /only while WitMesh itself is on the screen/);
  br.phone.foreground = true;
  assert.match(await run('screen_read', {}), /outside content[\s\S]*\[button\] 7/i);
  assert.match(await run('screen_act', { action: 'tap_text', text: '7' }), /after tap_text/);
  await assert.rejects(run('phone', { action: 'sms_list' }), /switched off/);
  await api('/api/android/tool', { name: 'sms', on: true, auth: { method: 'biometric' } });
  assert.match(await run('phone', { action: 'sms_list' }), /Lunch at 13:00/);
  const d = await tools.toolByName('phone').describe({ action: 'sms_send', to: '050', text: 'hi' });
  assert.ok(d.effects.includes('send') && d.effects.includes('irreversible'), 'sending an SMS is asked like any sending');
  assert.equal(await run('notify', { text: 'done' }), 'shown');
});

test("the agent's browser is the app's own web view, and never this phone itself", async () => {
  assert.match(await run('browser_open', { url: 'https://example.com' }), /Hello from the phone browser[\s\S]*1 a More/);
  await assert.rejects(run('browser_open', { url: 'http://127.0.0.1:' + s.uiPort + '/api/state' }), /on this phone itself/);
});

test('voice: a recording goes to the phone\'s recogniser and the answer is read by the phone\'s voice; nothing is left on disk', async () => {
  const wav = Buffer.alloc(44 + 3200); wav.write('RIFF', 0); wav.write('WAVE', 8);
  const r = await fetch(base + '/api/voice/stt?lang=en', { method: 'POST', headers: { cookie, 'content-type': 'audio/wav' }, body: wav });
  assert.equal((await r.json()).text, 'hello phone');
  const t = await fetch(base + '/api/tts', { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ text: 'שלום' }) });
  assert.equal(t.status, 200); assert.equal(Buffer.from(await t.arrayBuffer()).toString('latin1', 0, 4), 'RIFF');
  assert.deepEqual(fs.existsSync(path.join(dir, 'tmp')) ? fs.readdirSync(path.join(dir, 'tmp')) : [], []);
});

test('a deleted file goes to the agent\'s own bin on a phone (Android has no recycle bin for an app)', async () => {
  const f = path.join(dir, 'work-note.txt'); fs.writeFileSync(f, 'x'); await plat.trash(f);
  assert.equal(fs.existsSync(f), false); assert.equal(fs.readdirSync(path.join(dir, 'trash')).some((n) => n.endsWith('work-note.txt')), true);
});

test('programs of a computer are not offered to run on the phone: they are marked as work of a linked WitBox server', async () => {
  const cat = (await api('/api/state')).catalog;
  for (const id of ['chatgpt', 'xai-grok', 'google-antigravity', 'claude-code']) assert.equal(cat.find((x) => x.id === id)?.viaServer, true, id);
  for (const id of ['openai', 'anthropic', 'xai', 'google', 'ollama', 'custom']) assert.equal(cat.find((x) => x.id === id)?.viaServer, undefined, id);
  const r = await api('/api/provider/connect', { id: 'claude-code' }); assert.ok(r.status >= 400); assert.match(r.error, /WitBox server/);
  const c = await api('/api/provider/connect', { id: 'chatgpt' }); assert.ok(c.status >= 400); assert.match(c.error, /WitBox server/);
});

test('root: not in this edition, whatever is asked', async () => {
  const r = await plat.shell('id', { elevated: true }); assert.equal(r.code, 126); assert.match(r.out, /no root access/);
});

test('an organisation\'s phone is recognised', async () => {
  const android = await import('../core/android.mjs'); br.phone.managed = true; await android.init();
  assert.equal((await import('../core/platform.mjs')).enterprise().managed, false, 'asked once per run, like on a computer');
  assert.equal(android.device().managed, true);
});
