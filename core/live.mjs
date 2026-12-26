// WitMesh Live: the agent works on the screen the user is looking at, in any program.
// The work is done by the WitMesh Live tool (live/core: WitBox Live, built into WitMesh). It reads the screen ON THIS
// COMPUTER into a text map and carries out clicks, typing, keys and drags; it shows a small bar at the top of the
// screen while it works, with Stop on it, and moving the mouse stops it too. This file is the tool's "server":
//   · it starts the tool and keeps a line to it: a WebSocket on the loopback interface, which only a program that
//     shows this run's secret key can open;
//   · it is the deciding model for the tool: the tool's text map goes to one of the user's connected models and the
//     model's actions come back, only actions of the known kinds (cleanReply, as in WitBox's server/live.mjs);
//   · it gives the agent one tool, computer_use(task), and hands the task to the tool.
// Tool → here: {t:'init',gen,system,model} · {t:'user',gen,seq,text} · {t:'log',task,result} · {t:'end'} · {t:'diag',text} · {t:'voice',on}
// Here → tool: {t:'hello',lang} · {t:'start',…} · {t:'ready',gen,ms} · {t:'reply',gen,seq,text,ms} · {t:'error',gen,text} ·
//              {t:'task',text} · {t:'halt'} · {t:'stop'}
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { DATA, ROOT, WIN, config, uid, emit } from './store.mjs';
import * as providers from './providers.mjs';
import * as claudecode from './claudecode.mjs';
import { stream } from './engine/wire.mjs';

const fail = (message, status = 500) => Object.assign(new Error(message), { status });
const first = (list) => list.find((f) => { try { return fs.statSync(f).isFile(); } catch { return false; } }) || '';
const EXE = WIN ? 'witmesh-live.exe' : 'witmesh-live';
/** The tool's program on this computer, or ''. */
export const program = () => first([process.env.WITMESH_LIVE || '', path.join(ROOT, 'live', EXE), path.join(ROOT, 'live', 'core', 'target', 'release', EXE)].filter(Boolean));
/** Can the agent work on this screen? (Windows, or Linux with an X11 desktop.) */
export const available = () => !!program() && (WIN || (process.platform === 'linux' && !!process.env.DISPLAY));

// ---- the line: a WebSocket server for one client, text frames only ------------------------------------------------------------
const key = crypto.randomBytes(24).toString('hex');
let server = null, port = 0, child = null, sock = null, session = null, up = null, endT = null, listening = null, starting = null, shown = false;
/** Tell the windows: the agent is working on the screen now (they step aside) / it is done. */
const show = (on) => { if (shown !== on) { shown = on; emit('live', { on }); } };
const MAX = 800000;

function frame(text) {
  const b = Buffer.from(text), n = b.length;
  const h = n < 126 ? Buffer.from([0x81, n]) : n < 65536 ? Buffer.from([0x81, 126, n >> 8, n & 255]) : (() => { const x = Buffer.alloc(10); x[0] = 0x81; x[1] = 127; x.writeBigUInt64BE(BigInt(n), 2); return x; })();
  return Buffer.concat([h, b]);
}
const send = (o) => { try { if (sock && !sock.destroyed) sock.write(frame(JSON.stringify(o))); } catch {} };
function reader(s, onText) {
  let buf = Buffer.alloc(0), parts = [];
  s.on('data', (d) => {
    buf = Buffer.concat([buf, d]);
    for (;;) {
      if (buf.length < 2) return;
      const fin = buf[0] & 0x80, op = buf[0] & 15, masked = buf[1] & 0x80; let n = buf[1] & 127, at = 2;
      if (n === 126) { if (buf.length < 4) return; n = buf.readUInt16BE(2); at = 4; } else if (n === 127) { if (buf.length < 10) return; n = Number(buf.readBigUInt64BE(2)); at = 10; }
      if (n > MAX || !masked) return s.destroy(); // a client always masks; anything else is not our tool
      if (buf.length < at + 4 + n) return;
      const mask = buf.subarray(at, at + 4), data = Buffer.from(buf.subarray(at + 4, at + 4 + n)); for (let i = 0; i < n; i++) data[i] ^= mask[i & 3];
      buf = buf.subarray(at + 4 + n);
      if (op === 8) return s.end(Buffer.from([0x88, 0]));
      if (op === 9) { s.write(Buffer.concat([Buffer.from([0x8a, data.length]), data.subarray(0, 125)])); continue; }
      if (op === 10) continue;
      parts.push(data); if (parts.reduce((a, p) => a + p.length, 0) > MAX) return s.destroy();
      if (fin) { const text = Buffer.concat(parts).toString('utf8'); parts = []; onText(text); }
    }
  });
}
function listen() {
  if (server) return Promise.resolve();
  return listening ||= new Promise((ok, bad) => {
    const srv = http.createServer((req, res) => { res.writeHead(404); res.end(); });
    srv.on('upgrade', (req, s) => {
      const given = Buffer.from(String(req.headers['x-witmesh-local'] || '')), want = Buffer.from(key);
      const mine = given.length === want.length && crypto.timingSafeEqual(given, want) && String(req.url || '').startsWith('/ws/live') && !req.headers.origin; // a web page always names its origin; the tool never does
      if (!mine || !req.headers['sec-websocket-key']) { s.end('HTTP/1.1 403 Forbidden\r\n\r\n'); return; }
      const accept = crypto.createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
      s.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
      if (sock) try { sock.destroy(); } catch {}
      sock = s; s.setNoDelay(true);
      s.on('error', () => {}); s.on('end', () => s.destroy()); s.on('close', () => { if (sock === s) { sock = null; endSession('the tool went away'); } });
      reader(s, (text) => { let m; try { m = JSON.parse(text); } catch { return; } if (m && typeof m === 'object' && !Array.isArray(m)) { try { handle(m); } catch (e) { console.error('[live]', e.message); } } });
      send({ t: 'hello', lang: config.lang === 'en' ? 'en' : 'he' });
      up?.ok(); up = null;
    });
    srv.on('error', bad);
    srv.listen(0, '127.0.0.1', () => { server = srv; port = srv.address().port; ok(); });
  }).finally(() => { listening = null; });
}
/** The tool, running and connected. It shows nothing until a task starts. */
function ensure() { return sock ? Promise.resolve() : (starting ||= connect().finally(() => { starting = null; })); }
async function connect() {
  if (sock) return;
  const bin = program(); if (!bin) throw fail('the screen-control tool is not installed on this computer', 501);
  await listen();
  if (!child || child.exitCode !== null) {
    const dir = path.join(DATA, 'live'); fs.mkdirSync(dir, { recursive: true });
    const out = fs.openSync(path.join(dir, 'tool.log'), 'a');
    // its settings live with WitMesh's own data, and its speech stays off: the conversation by voice is WitMesh's
    const env = { ...process.env, WITMESH_LIVE_KEY: key, ...(WIN ? { APPDATA: dir } : { XDG_CONFIG_HOME: dir }) };
    child = spawn(bin, ['--connect', `http://127.0.0.1:${port}`, '--no-voice'], { env, cwd: path.dirname(bin), stdio: ['ignore', out, out], windowsHide: false });
    fs.closeSync(out);
    const me = child; child.on('error', () => {}); child.on('exit', () => { if (child === me) { child = null; endSession('the tool went away'); } });
  }
  await new Promise((ok, bad) => { up = { ok }; setTimeout(() => { if (up) { up = null; bad(fail('the screen-control tool did not start')); } }, 15000).unref?.(); });
}
export function shutdown() { clearTimeout(endT); endSession('closing'); try { send({ t: 'stop' }); } catch {} try { child?.kill(); } catch {} child = null; try { server?.close(); } catch {} server = null; }
process.on('exit', () => { try { child?.kill(); } catch {} });

// ---- what goes down to the tool: only actions of the known kinds, in the shape the tool reads, at most six, each
// field of its type and size. The tool keeps its own limits (password fields, system keys, 20 rounds); this is a
// second layer, so a model's answer can never carry anything else to the computer. (WitBox: server/live.mjs.)
const MAX_ACTS = 6;
const KEY_RE = /^(?:[A-Za-z0-9]+\+){0,4}(?:[A-Za-z][A-Za-z0-9]{0,15}|[^\s\p{C}+]|\+)$/u;
const int = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
const str = (v, max) => typeof v === 'string' && v.length <= max && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(v);
function cleanAction(x) {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return null;
  const k = x.do, id = x.id === undefined ? undefined : x.id;
  if (id !== undefined && !int(id, 0, 1e6)) return null;
  switch (k) {
    case 'click': case 'dblclick': return id === undefined ? null : { do: k, id };
    case 'type': return str(x.text, 20000) ? { do: k, ...(id !== undefined ? { id } : {}), text: x.text } : null;
    case 'key': return typeof x.key === 'string' && x.key.length <= 40 && KEY_RE.test(x.key) ? { do: k, key: x.key } : null;
    case 'scroll': return id !== undefined && (x.dy === undefined || int(x.dy, -1e6, 1e6)) ? { do: k, id, ...(x.dy !== undefined ? { dy: Math.max(-50, Math.min(50, x.dy)) } : {}) } : null;
    case 'drag': {
      const p = x.path; if (!Array.isArray(p) || p.length < 2 || p.length > 64) return null;
      const ok = (v) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 32767;
      if (!p.every((q) => Array.isArray(q) && q.length === 2 && ok(q[0]) && ok(q[1]))) return null;
      return { do: k, path: p.map((q) => [Math.round(q[0]), Math.round(q[1])]) };
    }
    case 'wait': return x.ms === undefined || int(x.ms, 0, 1e9) ? { do: k, ...(x.ms !== undefined ? { ms: Math.min(3000, x.ms) } : {}) } : null;
    case 'ask': case 'done': return x.say === undefined || str(x.say, 600) ? { do: k, ...(x.say !== undefined ? { say: x.say } : {}) } : null;
    default: return null;
  }
}
export function cleanReply(text) {
  const t = String(text || '').trim(); let v;
  for (const [o, c] of [['[', ']'], ['{', '}']]) { const i = t.indexOf(o), j = t.lastIndexOf(c); if (i >= 0 && j > i) { try { v = JSON.parse(t.slice(i, j + 1)); break; } catch {} } }
  const list = Array.isArray(v) ? v : v && typeof v === 'object' ? [v] : [], out = [];
  for (const x of list.slice(0, MAX_ACTS)) { const c = cleanAction(x); if (!c) break; out.push(c); }
  return out.length ? JSON.stringify(out) : '';
}

// ---- the deciding model: text in, text out, no tools ------------------------------------------------------------------------------
/** One of the user's connected models, the best rated for operating a computer; each step is short and there are many. */
function openBrain(system, localOnly) {
  const ref = providers.forKind('computer', 2, { localOnly });
  if (!ref) throw fail(localOnly ? 'this task is marked local and no local model is connected, so the screen was not sent to a cloud model' : 'no model is connected');
  const t = providers.target(ref), ctl = new AbortController();
  if (t.provider === claudecode.ID) { // Claude Code keeps the conversation itself: one session, a step is one more turn in it
    const id = crypto.randomUUID(); let n = 0;
    return { ref, stop: () => ctl.abort(), say: (text) => claudecode.text({ system, prompt: text, model: t.model, session: id, resume: n++ > 0, signal: ctl.signal }) };
  }
  const messages = [];
  return { ref, stop: () => ctl.abort(), say: async (text) => {
    messages.push({ role: 'user', content: [{ type: 'text', text }] });
    let out = '';
    for await (const e of stream({ target: { ...t, firstByteMs: 30000 }, caps: { images: false }, system, tools: [], messages, effortFields: {}, signal: AbortSignal.any([ctl.signal, AbortSignal.timeout(90000)]) })) if (e.type === 'text_delta') out += e.text;
    messages.push({ role: 'assistant', content: [{ type: 'text', text: out || '[]' }] });
    if (messages.length > 60) messages.splice(2, messages.length - 42); // the first map and the latest steps are what matter
    return out;
  } };
}

function endSession(why) {
  clearTimeout(endT);
  const s = session; if (!s) return; session = null; show(false);
  try { s.brain?.stop(); } catch {}
  for (const w of s.waiting.splice(0)) w.bad(fail(why === 'stopped' ? 'stopped' : 'the screen-control session ended: ' + why));
}
function handle(m) {
  const s = session;
  if (m.t === 'end') return endSession('closed on the screen');
  if (!s) return;
  if (m.t === 'init') {
    const gen = Number(m.gen) || 0; s.gen = gen;
    try { s.brain?.stop(); } catch {}
    try {
      s.brain = openBrain(String(m.system || '').slice(0, 20000) + `\n\nYou are working as the WitMesh agent "${config.device.name}" on the user's own computer, at the user's request. Write "say" texts in ${config.lang === 'en' ? 'English' : 'Hebrew'} unless the user writes in another language.`, s.localOnly);
      send({ t: 'ready', gen, ms: 1, model: s.brain.ref });
    } catch (e) { send({ t: 'error', gen, text: String(e.message).slice(0, 300) }); send({ t: 'stop' }); endSession(String(e.message)); }
    return;
  }
  if (m.t === 'user' && s.brain && m.gen === s.gen && typeof m.text === 'string') {
    const at = Date.now(), gen = s.gen, brain = s.brain;
    s.chain = (s.chain || Promise.resolve()).then(async () => { // one step at a time, in order
      try { const text = await brain.say(m.text.slice(0, 200000)); if (session === s && s.brain === brain) send({ t: 'reply', gen, seq: m.seq, text: cleanReply(text), ms: Date.now() - at }); }
      catch (e) { if (session === s && s.brain === brain) send({ t: 'error', gen, text: String(e?.message || e).slice(0, 300) }); }
    });
    return;
  }
  if (m.t === 'log') { // a task is over: its one-sentence result
    const w = s.waiting.shift(); if (w) w.ok(String(m.result || '').slice(0, 1000) || 'done');
    s.logged?.(); s.logged = null;
    if (!s.waiting.length) { show(false); idle(s); }
  }
}
/** The bar leaves the screen a little after the work is done. */
function idle(s) {
  clearTimeout(endT); endT = setTimeout(() => { if (session === s && !s.waiting.length) { send({ t: 'stop' }); endSession('idle'); } }, 12000); endT.unref?.();
}

/**
 * Do this on the screen. → the tool's one-sentence result. Stops when signal aborts, when the user presses Stop on the
 * bar or moves the mouse. The tool does one task at a time, so calls wait for their turn.
 */
let queue = Promise.resolve();
export function run(task, opts = {}) {
  let release; const slot = new Promise((r) => { release = r; }), turn = queue; queue = queue.then(() => slot);
  const stopped = () => Object.assign(new Error('stopped'), { name: 'AbortError' }), signal = opts.signal;
  return (async () => {
    let waited = false;
    try {
      await new Promise((ok, bad) => { if (signal?.aborted) return bad(stopped()); const on = () => bad(stopped()); signal?.addEventListener('abort', on, { once: true }); turn.then(() => { signal?.removeEventListener('abort', on); ok(); }); });
      waited = true; return await runOne(task, opts);
    } finally { if (waited) release(); else turn.then(release); }
  })();
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function runOne(task, { signal, localOnly = false } = {}) {
  const stopped = () => Object.assign(new Error('stopped'), { name: 'AbortError' });
  task = String(task || '').trim().slice(0, 2000); if (!task) throw fail('empty task', 400);
  if (!available()) throw fail(WIN || process.platform === 'linux' ? 'the screen-control tool is not installed on this computer' : 'working on the screen is supported on Windows and on Linux (X11)', 501);
  if (localOnly && !providers.forKind('computer', 2, { localOnly })) throw fail('this task is marked local and no local model is connected, so the screen was not sent to a cloud model');
  await ensure();
  if (signal?.aborted) throw stopped();
  clearTimeout(endT);
  if (session && session.localOnly !== localOnly) { send({ t: 'stop' }); endSession('another kind of task'); await sleep(400); } // its model was chosen for the other kind
  if (!session) { session = { sid: uid(12), gen: 0, brain: null, waiting: [], chain: null, localOnly, logged: null }; send({ t: 'start', sid: session.sid, bot: { id: config.device.id, name: config.device.name }, model: 'witmesh', models: [{ id: 'witmesh', name: 'WitMesh' }], lang: config.lang === 'en' ? 'en' : 'he' }); }
  const s = session; show(true);
  try {
    return await new Promise((ok, bad) => {
      const w = { ok: (v) => { done(); ok(v); }, bad: (e) => { done(); bad(e); } };
      const halt = (e) => { // the tool's own closing word for a halted task must not be taken for the next task's
        send({ t: 'halt' }); const i = s.waiting.indexOf(w); if (i < 0) return; s.waiting.splice(i, 1); done();
        Promise.race([new Promise((r) => { s.logged = r; }), sleep(2500)]).then(() => { s.logged = null; if (session === s && !s.waiting.length) { show(false); idle(s); } bad(e); });
      };
      const onAbort = () => halt(stopped());
      const t = setTimeout(() => halt(fail('working on the screen took too long and was stopped')), 10 * 60000);
      const done = () => { clearTimeout(t); signal?.removeEventListener('abort', onAbort); };
      signal?.addEventListener('abort', onAbort, { once: true });
      s.waiting.push(w); send({ t: 'task', text: task });
    });
  } finally { if (session !== s || !s.waiting.length) show(false); }
}
export const _test = { frame, key: () => key, port: () => port, listen, handle, state: () => session };
