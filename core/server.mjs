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
import * as claudecode from './claudecode.mjs';
import * as mesh from './mesh.mjs';
import * as totp from './totp.mjs';
import * as control from './control.mjs';
import * as voice from './voice.mjs';
import * as tts from './tts.mjs';
import * as witbox from './witbox.mjs';
import { authorizeChange } from './control.mjs';
import * as android from './android.mjs';
export { authorizeChange };
import { TOOLS, onThisDevice } from './tools/index.mjs';

const UI = path.join(ROOT, 'ui');
const MIME = { '.png': 'image/png', '.ico': 'image/x-icon', '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json' };
export function token() {
  const f = fileOf('ui.token');
  if (!fs.existsSync(f)) fs.writeFileSync(f, crypto.randomBytes(24).toString('base64url'), { mode: 0o600 });
  return fs.readFileSync(f, 'utf8').trim();
}
const eq = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const json = (res, status, obj) => { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(obj)); };
const readBody = (req, max = 30e6) => new Promise((resolve, reject) => { const chunks = []; let n = 0; req.on('data', (c) => { n += c.length; if (n > max) { reject(Object.assign(new Error('too large'), { status: 413 })); req.destroy(); } else chunks.push(c); }); req.on('end', () => resolve(Buffer.concat(chunks))); req.on('error', reject); });
const fail = (status, message, extra) => Object.assign(new Error(message), { status, ...extra });

// ---- the app's API ------------------------------------------------------------------------------------------------------------
let meshPort = 0;
async function fullState() {
  const priv = plat.privileges(), pc = publicConfig();
  return { version: VERSION, config: { ...pc, provider: providers.currentPublic(), accounts: pc.accounts.map((a) => ({ ...a, name: providers.nameOf(config.accounts.find((x) => x.id === a.id)), ratings: Object.fromEntries(a.models.slice(0, 400).map((m) => [m, providers.ratingOf(providers.ref(a.id, m)).level])) })) },
    models: { mode: config.models.mode, current: providers.current(), pool: providers.pool(), effort: config.models.effort || 'auto', fallback: providers.fallbackList() },
    privileges: priv, levels: { user: true, admin: plat.levelAllowed('admin', priv), root: plat.levelAllowed('root', priv) },
    enterprise: plat.enterprise(), authMethods: plat.authMethods(), platform: plat.describe(),
    approvals: policy.pendingApprovals(), conflicts: memory.conflicts(), roles: memory.ROLES, topics: memory.TOPICS,
    tools: onThisDevice().map((t) => ({ name: t.name, description: t.description.split('.')[0] })), catalog: providers.catalog(),
    mesh: await mesh.status(), devices: await mesh.devices(false), manyDevices: trustedPeers().length > 0,
    totpPending: !!config.security.totpSealed && !config.security.totpConfirmed, voice: { local: !!voice.engine(), voices: tts.voices(), name: tts.current(), rate: Number(config.voice.rate) || 1 }, witbox: await witbox.status() };
}

const routes = {
  'GET /api/state': async () => fullState(),
  'GET /api/conversations': async () => ({ list: agent.conversations() }),
  'GET /api/conversation': async (q) => ({ id: q.id, items: agent.view(q.id), running: agent.isRunning(q.id) }),
  'POST /api/conversation/delete': async (q, b) => { agent.forgetConversation(b.id); if (b.id === witbox.CONV) witbox.cleared(); return { ok: true }; }, // the conversation with WitBox is one on both sides: emptied here, emptied there
  'POST /api/chat': async (q, b) => {
    const conv = b.conv || agent.newConversation(), text = String(b.text || '').trim(); if (!text) throw fail(400, 'empty');
    if (agent.isRunning(conv)) throw fail(409, 'still working');
    agent.send(conv, text, { source: b.source === 'voice' ? 'voice' : 'chat', localOnly: !!b.localOnly }).catch((e) => emit('chat', { conv, ev: { kind: 'error', text: e.message } }));
    return { conv };
  },
  'POST /api/stop': async (q, b) => ({ ok: agent.stop(b.conv) }),
  'POST /api/approval': async (q, b) => {
    const a = policy.getApproval(b.id); if (!a) return { ok: false };
    // a change of permissions that came from WitBox: "allow" counts only with the same check as in Settings here
    if (a.kind === 'witbox-settings' && b.decision === 'allow') { const by = await authorizeChange({ ...(b.auth || {}), code: b.auth?.code || a.secret?.code }, a.secret?.summary || a.summary); return { ok: policy.answer(b.id, 'allow', { by: by.by || '' }) }; }
    return { ok: policy.answer(b.id, b.decision) };
  },

  // first run: nothing exists yet to protect, but the level must be one this user really has, and an organisation's
  // computer is set up only by an administrator
  'POST /api/setup': async (q, b) => {
    if (config.setupDone) throw fail(409, 'already set up');
    const priv = plat.privileges(), ent = plat.enterprise();
    if (ent.managed && !priv.canAdmin) throw fail(403, 'this computer belongs to an organisation: only an administrator can install WitMesh on it', { code: 'enterprise' });
    if (ent.managed && !b.enterpriseAck) throw fail(400, 'the warning about an organisation computer was not confirmed', { code: 'enterprise-ack' });
    if (!memory.ROLES[b.role]) throw fail(400, 'choose a role');
    const perms = control.cleanPermissions(b.permissions || { mode: 'basic' }, priv);
    Object.assign(config.device, { role: b.role, kind: b.kind === 'server' ? 'server' : 'desktop', name: String(b.name || config.device.name).slice(0, 40) });
    config.permissions = { ...perms, changedAt: Date.now() };
    if (config.device.kind === 'server') config.inbound.tasks = 'allow';
    if (b.lang) config.lang = b.lang === 'en' ? 'en' : 'he';
    config.setupDone = true; save(); return { ok: true };
  },
  // { auth, permissions: { mode, custom }, inbound, role, kind } — only what changes
  'POST /api/permissions': async (q, b) => {
    const n = control.cleanProtected(b); if (control.isEmpty(n)) throw fail(400, 'nothing to change');
    const by = await authorizeChange(b.auth, control.describe(n));
    control.applyProtected(n, by.by || 'this device'); return { ok: true };
  },
  'POST /api/settings': async (q, b) => { if (b.lang) config.lang = b.lang === 'en' ? 'en' : 'he'; if (b.voice) { if (b.voice.speak != null) config.voice.speak = !!b.voice.speak; if (b.voice.name != null && tts.voices().some((v) => v.id === b.voice.name)) config.voice.name = b.voice.name; if (b.voice.rate != null) config.voice.rate = Math.max(0.6, Math.min(2, Number(b.voice.rate) || 1)); } if (b.localOnly != null) config.ui.localOnly = !!b.localOnly; if (b.name != null) config.device.name = String(b.name).trim().slice(0, 40) || config.device.name; save(); return { ok: true }; },

  'POST /api/provider/connect': async (q, b) => providers.connect(b),
  // ---- the phone (Android): what Android lets the app do now, and the way to the place where the user switches it on
  'GET /api/android/state': async () => { if (!android.ANDROID) throw fail(404, 'not a phone'); return { ...(await android.state()), device: android.device(), rooted: android.EDITION === 'root' ? android.rooted() : false }; },
  'POST /api/android/grant': async (q, b) => { if (!android.ANDROID) throw fail(404, 'not a phone'); return android.call('grant', { what: String(b.what || '') }); },
  // switching a phone tool ON gives the agent more than it had: the same "is it you" as any change of permissions
  'POST /api/android/tool': async (q, b) => { if (!android.ANDROID) throw fail(404, 'not a phone'); const name = String(b.name || ''), on = !!b.on;
    if (on && name !== 'hide_codes' || !on && name === 'hide_codes') await authorizeChange(b.auth || {}, `phone tool ${name}: ${on ? 'on' : 'off'}`);
    return android.call('tool', { name, on }); },
  'GET /api/provider/claude-code': async () => claudecode.status(),
  'POST /api/provider/claude-code/signin': async () => claudecode.openSignIn(),
  'GET /api/provider/subscriptions': async () => providers.subscriptions(),
  'POST /api/provider/sub/status': async (q, b) => providers.subStatus(b.id),
  'POST /api/provider/sub/signin': async (q, b) => providers.subSignIn(b.id),
  'POST /api/provider/sub/risk': async (q, b) => providers.subAcceptRisk(b.id),
  'POST /api/provider/sub/signout': async (q, b) => providers.subSignOut(b.account),
  'GET /api/provider/quotas': async (q) => providers.quotas(q.get?.('force') === '1'),
  'GET /api/provider/local': async () => providers.detectLocal(),
  'POST /api/provider/probe': async (q, b) => providers.probe(b.account, b.model),
  'POST /api/provider/rename': async (q, b) => providers.rename(b.account, b.name),
  'POST /api/provider/refresh': async (q, b) => providers.refresh(b.account),
  // { mode } · { current } · { on: { account, model, on } } · { add: { account, model } }
  'POST /api/provider/choice': async (q, b) => providers.choice(b),
  'POST /api/provider/model': async (q, b) => providers.choice({ current: b.model, mode: 'manual' }),
  'POST /api/provider/disconnect': async (q, b) => { const r = await providers.disconnect(b.account); return { ok: true, revoked: r.revoked }; },
  'POST /api/provider/plan/signin': async (q, b) => providers.planSignIn(b),
  'POST /api/provider/plan/status': async (q, b) => providers.planStatus(b.id),
  'POST /api/provider/plan/cancel': async (q, b) => providers.planCancel(b.id),

  'GET /api/witbox': async () => witbox.status(),
  'POST /api/witbox/link': async (q, b) => witbox.link({ url: b.url }),
  'POST /api/witbox/decline': async (q, b) => { witbox.decline(b.serverId); return { ok: true }; },
  'POST /api/witbox/leave': async () => { await witbox.leave(); return { ok: true }; },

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
        const view = u.searchParams.get('view'), extra = u.searchParams.get('voice');
        res.writeHead(302, { 'set-cookie': `wm=${tok}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000`, location: '/' + (/^[a-z]{1,10}$/.test(view || '') ? '?view=' + view + (extra === '1' ? '&voice=1' : '') : '') }); return res.end();
      }
      const authed = cookie && eq(cookie, tok);
      if (!u.pathname.startsWith('/api/')) { if (!authed && u.pathname === '/') { res.writeHead(401, { 'content-type': 'text/plain; charset=utf-8' }); return res.end('Open WitMesh with the command: witmesh open'); } return serveStatic(req, res, u.pathname); }
      if (!authed) return json(res, 401, { error: 'not signed in' });
      if (req.method === 'POST' && !/^(application\/(json|octet-stream)|audio\/wav)/.test(req.headers['content-type'] || '')) return json(res, 415, { error: 'unsupported' });
      if (u.pathname === '/api/events') {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' }); res.write(': hello\n\n');
        const on = (e) => res.write(`data: ${JSON.stringify(e)}\n\n`), ka = setInterval(() => res.write(': ka\n\n'), 25000);
        bus.on('event', on); req.on('close', () => { bus.off('event', on); clearInterval(ka); }); return;
      }
      if (u.pathname === '/api/voice/warm' && req.method === 'POST') { tts.warm(); return json(res, 200, voice.warm()); }
      if (u.pathname === '/api/tts' && req.method === 'POST') { // one sentence in the agent's voice (tts.mjs), as WAV
        const b = JSON.parse((await readBody(req, 1e5)).toString('utf8') || '{}'), wav = await tts.say({ text: b.text, rate: b.rate || config.voice.rate, voice: b.voice });
        res.writeHead(200, { 'content-type': 'audio/wav', 'content-length': wav.length, 'cache-control': 'no-store' }); return res.end(wav);
      }
      if (u.pathname === '/api/voice/stt' && req.method === 'POST') {
        const body = await readBody(req), gone = new AbortController(); // the window gave up on this sentence (the user went on talking): stop working on it
        res.on('close', () => { if (!res.writableEnded) gone.abort(); });
        return json(res, 200, { text: await voice.transcribe(body, u.searchParams.get('lang') || 'auto', { signal: gone.signal }) });
      }
      const h = routes[`${req.method} ${u.pathname}`]; if (!h) return json(res, 404, { error: 'not found' });
      let body = {}; if (req.method === 'POST') { try { body = JSON.parse((await readBody(req, 2e6)).toString('utf8') || '{}'); } catch (e) { if (e.status) throw e; throw fail(400, 'the request is not valid JSON'); } }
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
  load(); await android.init(); const s = await startServers(opts);
  routines.start(); await mesh.start(s.meshPort); mesh.watch(); witbox.start({ send: agent.send, stop: agent.stop, isRunning: agent.isRunning, history: agent.history, add: agent.add, clear: agent.forgetConversation, reload: agent.reload });
  return s;
}
