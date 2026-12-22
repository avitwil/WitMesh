// The agent's two doors, both on the loopback interface only:
//   · the app door (config.ui.port): the local interface and its API. A page gets in with the device's token (a cookie
//     set once from the link `witmesh open` prints); requests from another site or another host name are refused.
//   · the mesh door (a random port): only the Tailscale sidecar may use it (it proves itself with a secret made at
//     start), and it says which Tailscale node each request came from.
// Nothing listens on the computer's real network interfaces.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { config, save, load, publicConfig, bus, emit, fileOf, ROOT, DATA, VERSION, trustedPeers, uid } from './store.mjs';
import * as plat from './platform.mjs';
import * as policy from './policy.mjs';
import * as agent from './agent.mjs';
import * as memory from './memory.mjs';
import * as routines from './routines.mjs';
import * as providers from './providers.mjs';
import * as mesh from './mesh.mjs';
import * as totp from './totp.mjs';
import { TOOLS } from './tools/index.mjs';

const UI = path.join(ROOT, 'ui');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json' };
export function token() {
  const f = fileOf('ui.token');
  if (!fs.existsSync(f)) fs.writeFileSync(f, crypto.randomBytes(24).toString('base64url'), { mode: 0o600 });
  return fs.readFileSync(f, 'utf8').trim();
}
const eq = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const json = (res, status, obj) => { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(obj)); };
const readBody = (req, max = 30e6) => new Promise((resolve, reject) => { const chunks = []; let n = 0; req.on('data', (c) => { n += c.length; if (n > max) { reject(Object.assign(new Error('too large'), { status: 413 })); req.destroy(); } else chunks.push(c); }); req.on('end', () => resolve(Buffer.concat(chunks))); req.on('error', reject); });
const fail = (status, message, extra) => Object.assign(new Error(message), { status, ...extra });

// ---- "only the user changes permissions" -----------------------------------------------------------------------------------
// One device: the computer's password or fingerprint. More than one: a code from the authenticator app AND a yes from
// another joined device. The agent has no tool that reaches this, does not know the password and cannot press "allow"
// on another device.
const tries = { n: 0, until: 0 };
export async function authorizeChange(auth = {}, summary = '', { peerOk = true } = {}) {
  if (Date.now() < tries.until) throw fail(429, 'too many wrong attempts; wait a few minutes');
  const wrong = (m, code) => { if (++tries.n >= 5) { tries.n = 0; tries.until = Date.now() + 5 * 60000; } return fail(403, m, { code }); };
  const many = trustedPeers().length > 0;
  if (many && config.security.totpConfirmed) { if (!totp.verify(mesh.totpSecret(), auth.code)) throw wrong('the authenticator code is not right', 'code'); }
  else { const r = await plat.osAuth({ method: auth.method === 'biometric' ? 'biometric' : 'password', password: auth.password, reason: 'WitMesh: ' + summary }); if (!r.ok) throw wrong(r.why === 'not-available' ? 'this way of checking is not available on this computer' : 'the computer did not accept the password', 'os'); }
  tries.n = 0;
  if (many && peerOk) { const r = await mesh.peerApproval('permissions', summary); if (!r.ok) throw fail(403, r.by ? `declined on ${r.by}` : 'no other device approved', { code: 'peer' }); return { by: r.by }; }
  return {};
}

// ---- speech to text, on this computer ---------------------------------------------------------------------------------------
function whisper() {
  const bin = plat.which('whisper-cli') || plat.which('whisper-cpp'); if (!bin || !plat.which('ffmpeg')) return null;
  const dir = path.join(DATA, 'models'); let model = process.env.WITMESH_WHISPER_MODEL || '';
  if (!model) try { model = fs.readdirSync(dir).filter((f) => /^ggml-.*\.bin$/.test(f)).map((f) => path.join(dir, f))[0] || ''; } catch {}
  return model && fs.existsSync(model) ? { bin, model } : null;
}
async function transcribe(audio, lang) {
  const w = whisper(); if (!w) throw fail(501, 'no local speech recognition on this computer');
  const base = path.join(os.tmpdir(), 'wm-' + uid(6)), src = base + '.in', wav = base + '.wav';
  fs.writeFileSync(src, audio, { mode: 0o600 });
  try {
    const c = await plat.run('ffmpeg', ['-y', '-loglevel', 'error', '-i', src, '-ar', '16000', '-ac', '1', wav], { timeout: 30000 });
    if (c.code !== 0) throw fail(400, 'the recording could not be read');
    const r = await plat.run(w.bin, ['-m', w.model, '-l', (lang || 'he').slice(0, 2), '-nt', '-np', '-f', wav], { timeout: 120000, stderr: false });
    if (r.code !== 0) throw fail(500, 'speech recognition failed');
    return r.out.replace(/\[[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim();
  } finally { for (const f of [src, wav]) try { fs.unlinkSync(f); } catch {} }
}

// ---- the app's API ------------------------------------------------------------------------------------------------------------
let meshPort = 0;
async function fullState() {
  const priv = plat.privileges();
  return { version: VERSION, config: publicConfig(), privileges: priv, levels: { user: true, admin: plat.levelAllowed('admin', priv), root: plat.levelAllowed('root', priv) },
    enterprise: plat.enterprise(), authMethods: plat.authMethods(), platform: plat.describe(),
    approvals: policy.pendingApprovals(), conflicts: memory.conflicts(), roles: memory.ROLES, topics: memory.TOPICS,
    tools: TOOLS.map((t) => ({ name: t.name, description: t.description.split('.')[0] })), catalog: providers.catalog(),
    mesh: await mesh.status(), devices: await mesh.devices(false), manyDevices: trustedPeers().length > 0,
    totpPending: !!config.security.totpSealed && !config.security.totpConfirmed, voice: { local: !!whisper() } };
}
const PERM_SUMMARY = (b) => [b.osLevel && `system level: ${b.osLevel}`, b.mode && `approvals: ${b.mode}`, b.scoped && 'the chosen tools, programs and folders', b.inbound && 'what other devices may ask', b.role && `role: ${b.role}`, b.kind && `kind: ${b.kind}`].filter(Boolean).join(', ');

const routes = {
  'GET /api/state': async () => fullState(),
  'GET /api/conversations': async () => ({ list: agent.conversations() }),
  'GET /api/conversation': async (q) => ({ id: q.id, items: agent.view(q.id), running: agent.isRunning(q.id) }),
  'POST /api/conversation/delete': async (q, b) => { agent.forgetConversation(b.id); return { ok: true }; },
  'POST /api/chat': async (q, b) => {
    const conv = b.conv || agent.newConversation(), text = String(b.text || '').trim(); if (!text) throw fail(400, 'empty');
    if (agent.isRunning(conv)) throw fail(409, 'still working');
    agent.send(conv, text, { source: b.source === 'voice' ? 'voice' : 'chat', localOnly: !!b.localOnly }).catch((e) => emit('chat', { conv, ev: { kind: 'error', text: e.message } }));
    return { conv };
  },
  'POST /api/stop': async (q, b) => ({ ok: agent.stop(b.conv) }),
  'POST /api/approval': async (q, b) => ({ ok: policy.answer(b.id, b.decision) }),

  // first run: nothing exists yet to protect, but the level must be one this user really has, and an organisation's
  // computer is set up only by an administrator
  'POST /api/setup': async (q, b) => {
    if (config.setupDone) throw fail(409, 'already set up');
    const priv = plat.privileges(), ent = plat.enterprise();
    if (ent.managed && !priv.canAdmin) throw fail(403, 'this computer belongs to an organisation: only an administrator can install WitMesh on it', { code: 'enterprise' });
    if (ent.managed && !b.enterpriseAck) throw fail(400, 'the warning about an organisation computer was not confirmed', { code: 'enterprise-ack' });
    if (!plat.levelAllowed(b.osLevel || 'user', priv)) throw fail(403, 'this user does not have that level on this computer');
    if (!memory.ROLES[b.role]) throw fail(400, 'choose a role');
    Object.assign(config.device, { role: b.role, kind: b.kind === 'server' ? 'server' : 'desktop', name: String(b.name || config.device.name).slice(0, 40) });
    Object.assign(config.permissions, { osLevel: b.osLevel || 'user', mode: ['full', 'partial', 'scoped'].includes(b.mode) ? b.mode : 'partial', changedAt: Date.now() });
    if (config.device.kind === 'server') config.inbound.tasks = 'allow';
    if (b.lang) config.lang = b.lang === 'en' ? 'en' : 'he';
    config.setupDone = true; save(); return { ok: true };
  },
  'POST /api/permissions': async (q, b) => {
    const priv = plat.privileges(true);
    if (b.osLevel && !['user', 'admin', 'root'].includes(b.osLevel)) throw fail(400, 'unknown level');
    if (b.osLevel && !plat.levelAllowed(b.osLevel, priv)) throw fail(403, 'this user does not have that level on this computer', { code: 'level' });
    if (b.mode && !['full', 'partial', 'scoped'].includes(b.mode)) throw fail(400, 'unknown mode');
    if (b.role && !memory.ROLES[b.role]) throw fail(400, 'unknown role');
    const by = await authorizeChange(b.auth, PERM_SUMMARY(b));
    const p = config.permissions;
    if (b.osLevel) p.osLevel = b.osLevel; if (b.mode) p.mode = b.mode;
    if (b.scoped) p.scoped = { tools: (b.scoped.tools || []).filter((t) => TOOLS.some((x) => x.name === t)), apps: (b.scoped.apps || []).map((a) => String(a).trim().toLowerCase()).filter(Boolean).slice(0, 200), folders: (b.scoped.folders || []).map((f) => String(f).trim()).filter(Boolean).slice(0, 100) };
    if (b.inbound) config.inbound = { memory: !!b.inbound.memory, tasks: ['ask', 'allow', 'deny'].includes(b.inbound.tasks) ? b.inbound.tasks : 'ask' };
    if (b.role) config.device.role = b.role; if (b.kind) config.device.kind = b.kind === 'server' ? 'server' : 'desktop';
    p.changedAt = Date.now(); p.changedBy = by.by || 'this device'; save(); return { ok: true };
  },
  'POST /api/settings': async (q, b) => { if (b.lang) config.lang = b.lang === 'en' ? 'en' : 'he'; if (b.voice) Object.assign(config.voice, { lang: String(b.voice.lang || config.voice.lang).slice(0, 10), speak: b.voice.speak ?? config.voice.speak, browserStt: !!b.voice.browserStt }); save(); return { ok: true }; },

  'POST /api/provider/connect': async (q, b) => providers.connect(b),
  'POST /api/provider/model': async (q, b) => { providers.setModel(b.model); return { ok: true }; },
  'POST /api/provider/disconnect': async () => { providers.disconnect(); return { ok: true }; },

  'GET /api/memory': async () => ({ items: memory.all().map(memory.pub).sort((a, b) => b.at - a.at), conflicts: memory.conflicts() }),
  'POST /api/memory': async (q, b) => { const i = memory.save(b); const r = i.scope === 'user' ? await mesh.checkKey(i).catch(() => null) : null; return { item: memory.pub(i), conflicts: r?.conflicts?.length || 0 }; },
  'POST /api/memory/forget': async (q, b) => ({ ok: memory.forget(b.id) }),
  'POST /api/memory/check': async (q, b) => mesh.askPeersMemory(String(b.q || ''), {}).then((r) => ({ asked: r.asked, adopted: r.adopted.length, conflicts: r.conflicts.length, held: r.held, released: r.released })),
  'POST /api/conflict': async (q, b) => { const r = await mesh.resolveConflict(b.id, b.choice, b.text); return { item: memory.pub(r.item), pending: r.pending }; },

  'GET /api/routines': async () => ({ list: routines.list() }),
  'POST /api/routines': async (q, b) => ({ routine: routines.create(b) }),
  'POST /api/routines/patch': async (q, b) => ({ routine: routines.patch(b.id, b) }),
  'POST /api/routines/delete': async (q, b) => ({ ok: routines.remove(b.id) }),
  'POST /api/routines/run': async (q, b) => { routines.runNow(b.id); return { ok: true }; },

  'POST /api/mesh/enable': async (q, b) => { await mesh.enable(!!b.on, meshPort); return { ok: true }; },
  'POST /api/mesh/refresh': async () => ({ devices: await mesh.devices(true), mesh: await mesh.status() }),
  'POST /api/mesh/join': async (q, b) => mesh.join(b.deviceId),
  'GET /api/mesh/totp': async () => { if (config.security.totpConfirmed || !config.security.totpSealed) throw fail(404, 'nothing to enrol'); const s = mesh.totpSecret(); return { secret: s, uri: totp.uri(s, plat.privileges().user) }; },
  'POST /api/mesh/totp/confirm': async (q, b) => { if (!mesh.confirmTotp(b.code)) throw fail(403, 'the code is not right'); return { ok: true }; },
  // a lost device: the code from the authenticator (or, before one was enrolled, the computer's password). No yes from
  // another device is asked for — the other device may be the one that is lost.
  'POST /api/mesh/revoke': async (q, b) => { await authorizeChange(b.auth, 'cut off ' + (config.peers[b.deviceId]?.name || 'a device'), { peerOk: false }); return mesh.revoke(b.deviceId, b.auth?.code); },
  'POST /api/mesh/unrevoke': async (q, b) => { await authorizeChange(b.auth, 'let a device that was cut off back in', { peerOk: false }); mesh.unrevoke(b.deviceId); return { ok: true }; },
};

function serveStatic(req, res, pathname) {
  const rel = pathname === '/' ? 'index.html' : pathname.slice(1), f = path.join(UI, rel);
  if (!f.startsWith(UI + path.sep) || !fs.existsSync(f) || !fs.statSync(f).isFile()) { res.writeHead(404); return res.end('not found'); }
  res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-store', 'content-security-policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; connect-src 'self'; media-src 'self' blob:", 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer' });
  fs.createReadStream(f).pipe(res);
}

export async function startServers({ uiPort = config.ui.port } = {}) {
  const tok = token();
  const app = http.createServer(async (req, res) => {
    try {
      const port = app.address().port, hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
      if (!hosts.includes(req.headers.host)) { res.writeHead(403); return res.end('forbidden'); }                         // another name pointing at this computer
      const origin = req.headers.origin; if (origin && !hosts.some((h) => origin === 'http://' + h)) { res.writeHead(403); return res.end('forbidden'); } // a page of another site
      const u = new URL(req.url, 'http://x'), cookie = /(?:^|;\s*)wm=([^;]+)/.exec(req.headers.cookie || '')?.[1];
      if (u.searchParams.get('t')) {
        if (!eq(u.searchParams.get('t'), tok)) { res.writeHead(403); return res.end('forbidden'); }
        res.writeHead(302, { 'set-cookie': `wm=${tok}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000`, location: '/' }); return res.end();
      }
      const authed = cookie && eq(cookie, tok);
      if (!u.pathname.startsWith('/api/')) { if (!authed && u.pathname === '/') { res.writeHead(401, { 'content-type': 'text/plain; charset=utf-8' }); return res.end('Open WitMesh with the command: witmesh open'); } return serveStatic(req, res, u.pathname); }
      if (!authed) return json(res, 401, { error: 'not signed in' });
      if (req.method === 'POST' && !/^application\/(json|octet-stream)/.test(req.headers['content-type'] || '')) return json(res, 415, { error: 'unsupported' });
      if (u.pathname === '/api/events') {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' }); res.write(': hello\n\n');
        const on = (e) => res.write(`data: ${JSON.stringify(e)}\n\n`), ka = setInterval(() => res.write(': ka\n\n'), 25000);
        bus.on('event', on); req.on('close', () => { bus.off('event', on); clearInterval(ka); }); return;
      }
      if (u.pathname === '/api/voice/stt' && req.method === 'POST') return json(res, 200, { text: await transcribe(await readBody(req), u.searchParams.get('lang') || config.voice.lang) });
      const h = routes[`${req.method} ${u.pathname}`]; if (!h) return json(res, 404, { error: 'not found' });
      const body = req.method === 'POST' ? JSON.parse((await readBody(req, 2e6)).toString('utf8') || '{}') : {};
      json(res, 200, await h(Object.fromEntries(u.searchParams), body));
    } catch (e) { json(res, e.status || 500, { error: e.message || String(e), code: e.code }); }
  });
  app.keepAliveTimeout = 65000;
  await new Promise((res, rej) => { app.once('error', rej); app.listen(uiPort, '127.0.0.1', res); });

  const door = http.createServer(async (req, res) => {
    try {
      if (!eq(req.headers['x-wm-secret'] || '', mesh.sidecarSecret)) { res.writeHead(403); return res.end(); }
      const from = { node: String(req.headers['x-wm-peer-node'] || ''), name: String(req.headers['x-wm-peer-name'] || ''), addr: String(req.headers['x-wm-peer-addr'] || '') };
      if (!from.node) { res.writeHead(403); return res.end(); }
      const raw = req.method === 'POST' ? (await readBody(req, 2e6)).toString('utf8') : ''; let body = null; try { body = raw ? JSON.parse(raw) : null; } catch { return json(res, 400, { error: 'bad json' }); }
      const r = await mesh.handle(req.method, req.url, body, from, agent.send); json(res, r.status, r.json);
    } catch (e) { json(res, 500, { error: 'internal' }); if (process.env.WITMESH_DEBUG) console.error(e); }
  });
  await new Promise((res) => door.listen(0, '127.0.0.1', res));
  meshPort = door.address().port;
  return { app, door, uiPort: app.address().port, meshPort, url: `http://127.0.0.1:${app.address().port}/?t=${tok}` };
}

export async function boot(opts) {
  load(); const s = await startServers(opts);
  routines.start(); await mesh.start(s.meshPort); mesh.watch();
  return s;
}
