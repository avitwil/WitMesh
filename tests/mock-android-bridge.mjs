// A stand-in for the WitMesh app on a phone (android/…/Bridge.java): the same door on loopback, with a phone that exists
// only in memory. Used by tests/android.test.mjs, and by hand to look at the phone's screens in a desktop browser:
//   node tests/mock-android-bridge.mjs        prints the environment to start the agent with
import http from 'node:http';
import fs from 'node:fs';

export async function startBridge({ edition = 'adb', token = 'bridge-secret-of-this-run-0123456789' } = {}) {
  const phone = { calls: [], fingerprint: true, lock: true, foreground: true, state: { accessibility: false, allFiles: false, notifications: true, mic: true, battery: false, overlay: false },
    tools: Object.fromEntries(['sms', 'sms_send', 'calls', 'dial', 'contacts', 'notifications', 'notif_reply', 'calendar', 'location'].map((t) => [t, { on: false, granted: false }])), hideCodes: true,
    page: { url: '', title: '' }, managed: false };
  const fail = (error, code = '') => Object.assign(new Error(error), { code });
  const act = {
    info: () => ({ model: 'Pixel Test 9', release: '14', sdk: 34, edition, managed: phone.managed, signs: phone.managed ? ['device owner: com.example.mdm'] : [], biometric: phone.fingerprint, credential: phone.lock, speech: true, tts: true }),
    state: () => ({ edition, control: edition !== 'regular', ...phone.state, foreground: phone.foreground, tools: edition === 'regular' ? {} : phone.tools, hideCodes: phone.hideCodes }),
    grant: (a) => { if (a.what in phone.state) phone.state[a.what] = true; else if (a.what === 'listener') { phone.tools.notifications.granted = phone.tools.notif_reply.granted = true; } else if (a.what.startsWith('tool:')) phone.tools[a.what.slice(5)].granted = true; return { opened: true }; },
    tool: (a) => { if (a.name === 'hide_codes') phone.hideCodes = !!a.on; else if (phone.tools[a.name]) phone.tools[a.name].on = !!a.on; else throw fail('unknown phone tool: ' + a.name); return act.state(); },
    auth: () => { if (!phone.lock) throw fail('this phone has no fingerprint and no screen lock set up', 'none'); return { verified: phone.fingerprint, why: phone.fingerprint ? '' : 'refused' }; },
    open: (a) => { if (!phone.foreground && !phone.state.overlay) throw fail('Android lets WitMesh open an app only while WitMesh itself is on the screen.'); if (a.target === 'nothing') throw fail('there is no app called "nothing" on this phone; see apps_list'); return { opened: a.target }; },
    apps: (a) => ({ apps: [{ label: 'Calculator', package: 'com.example.calc' }, { label: 'Maps', package: 'com.example.maps' }].filter((x) => x.label.toLowerCase().includes(a.query || '')) }),
    notify: () => ({}),
    web: (a) => {
      if (a.op === 'open') { if (/^https?:\/\/(127\.|localhost|\[::1\])/.test(a.url)) throw fail("the agent's browser does not open addresses on this phone itself"); phone.page = { url: a.url, title: 'Example page' }; return {}; }
      if (a.op === 'eval') return { value: /data-wm=/.test(a.expression) && !/querySelectorAll/.test(a.expression) ? true : JSON.stringify({ url: phone.page.url, title: phone.page.title, text: 'Hello from the phone browser', elements: [{ n: 1, tag: 'a', type: '', label: 'More', href: 'https://example.com/more' }] }) };
      return {};
    },
    screen: (a) => { if (!phone.state.accessibility) throw fail('the screen service is switched off'); return { text: `App: com.example.calc\nScreen 1080x2200\n[button] 7 (after ${a.action})` }; },
    phone: (a) => { const tool = { sms_list: 'sms', sms_send: 'sms_send', contacts: 'contacts' }[a.action] || a.action; if (!phone.tools[tool]?.on) throw fail(`tool_off: '${tool}' is switched off on this device`); return { result: a.action === 'sms_list' ? { messages: [{ from: 'Dana', text: 'Lunch at 13:00?' }] } : { ok: true } }; },
    stt: (a) => { if (!fs.existsSync(a.file)) throw fail('no recording'); return { text: a.lang === 'en' ? 'hello phone' : 'שלום טלפון' }; },
    tts: (a) => { const pcm = Buffer.alloc(3200), h = Buffer.alloc(44); h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(16000, 24); h.writeUInt32LE(32000, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(pcm.length, 40); fs.writeFileSync(a.file, Buffer.concat([h, pcm])); return {}; },
  };
  const server = http.createServer(async (req, res) => {
    const send = (code, j) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(j)); };
    if (req.method !== 'POST' || req.url !== '/call') return send(404, { ok: false, error: 'not found' });
    if (req.headers['x-wm-bridge'] !== token) return send(403, { ok: false, error: 'forbidden' });
    let raw = ''; for await (const c of req) raw += c;
    const { action, args = {} } = JSON.parse(raw || '{}'); phone.calls.push({ action, args });
    try { if (!act[action]) throw fail('unknown action: ' + action); send(200, { ok: true, ...(await act[action](args)) }); } catch (e) { send(200, { ok: false, error: e.message, code: e.code || '' }); }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const env = { WITMESH_ANDROID_BRIDGE: `http://127.0.0.1:${server.address().port}`, WITMESH_ANDROID_TOKEN: token, WITMESH_ANDROID_EDITION: edition, WITMESH_DEVICE_NAME: 'Pixel Test 9' };
  return { phone, env, server, close: () => server.close() };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const b = await startBridge({ edition: process.argv[2] || 'adb' });
  console.log(Object.entries(b.env).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(' '));
}
