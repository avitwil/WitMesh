// The link between this agent and the user's WitBox server ("link v1", docs/WITBOX_LINK.md; the server's side is
// WitBox's server/meshlink.mjs).
//  - A WitBox server that works on this computer is noticed (it leaves a small file saying where its socket is), and the
//    user is ASKED. Nothing is linked before the user says yes here.
//  - Once linked, this agent shows in WitBox as one more bot. It always calls out to the server (one long request that
//    stays open); the server never dials the device. Work the server hands over runs under this device's own rule for
//    work from outside; memory is asked for, never synchronised.
//  - Settings changed in WitBox arrive here as a request. Name, language and model choice are applied. Permissions,
//    what others may ask, role and kind are confirmed HERE, by the same check as in the app's own settings (control.mjs):
//    the computer's password never travels through the server.
//  - When the server is off, the agent goes on working alone and tries again later.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import { config, save, emit, VERSION, WIN } from './store.mjs';
import { seal, open } from './vault.mjs';
import * as policy from './policy.mjs';
import * as memory from './memory.mjs';
import * as mesh from './mesh.mjs';
import * as control from './control.mjs';
import * as providers from './providers.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fail = (status, message, extra) => Object.assign(new Error(message), { status, ...extra });
const infoFile = () => path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'witbox', 'server.json');
const hello = () => ({ proto: 1, kind: config.device.kind, version: VERSION, caps: ['memory', 'task', 'settings'], device: { id: config.device.id, name: config.device.name, role: config.device.role, os: config.device.os } });

// ---- one request to the server: over its own socket on this computer, or to its address ------------------------------------
function call(where, method, p, body, { key = '', timeout = 15000, signal } = {}) {
  return new Promise((done, bad) => {
    const data = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const headers = { accept: 'application/json', ...(data ? { 'content-type': 'application/json', 'content-length': data.length } : {}), ...(key ? { authorization: 'Bearer ' + key } : {}) };
    let req;
    if (where.socket) req = http.request({ socketPath: where.socket, path: p, method, headers });
    else { let u; try { u = new URL(p, where.url); } catch { return bad(fail(400, 'the address is not valid')); } if (!/^https?:$/.test(u.protocol)) return bad(fail(400, 'the address is not valid')); req = (u.protocol === 'https:' ? https : http).request(u, { method, headers }); }
    const t = setTimeout(() => req.destroy(new Error('timeout')), timeout);
    signal?.addEventListener('abort', () => req.destroy(new Error('stopped')), { once: true });
    req.on('error', (e) => { clearTimeout(t); bad(Object.assign(e, { offline: true })); });
    req.on('response', (res) => { let raw = ''; res.setEncoding('utf8'); res.on('data', (c) => { if (raw.length < 4e6) raw += c; }); res.on('end', () => { clearTimeout(t); let json = {}; try { json = JSON.parse(raw); } catch {} done({ status: res.statusCode, json }); }); });
    req.end(data || undefined);
  });
}
async function ok(where, method, p, body, o) { const r = await call(where, method, p, body, o); if (r.status >= 400) throw fail(r.status, r.json.error || 'HTTP ' + r.status, { code: r.json.code }); return r.json; }

// ---- is there a WitBox server on this computer? -----------------------------------------------------------------------------------
let found = null, foundAt = 0;
export async function detect(fresh = false) {
  if (!fresh && Date.now() - foundAt < 20000) return found;
  foundAt = Date.now(); found = null;
  if (WIN) return null; // a WitBox server runs on Linux; from Windows it is linked by its address
  let info; try { info = JSON.parse(fs.readFileSync(infoFile(), 'utf8')); } catch { return null; }
  if (info?.product !== 'witbox' || info.proto !== 1 || typeof info.socket !== 'string' || !path.isAbsolute(info.socket)) return null;
  try {
    const h = await ok({ socket: info.socket }, 'GET', '/mesh/v1/hello', undefined, { timeout: 4000 });
    if (h.kind === 'witbox' && h.proto === 1) found = { serverId: String(h.serverId || info.serverId || ''), name: String(h.name || info.name || 'WitBox').slice(0, 60), version: String(h.version || ''), socket: info.socket, url: String(h.url || info.url || '') };
  } catch {}
  return found;
}

// ---- state --------------------------------------------------------------------------------------------------------------------------
const live = { state: 'off', error: '', waiting: null, loop: 0 }; // off | waiting (for a yes in WitBox) | online | offline
let run = null; // agent.send, given at start
const w = () => config.witbox;
const where = () => (w().socket && fs.existsSync(w().socket) ? { socket: w().socket } : w().url ? { url: w().url } : null);
const keyOf = () => (w().keySealed ? open(w().keySealed) : '');
export const linked = () => !!w().linked;
export async function status() {
  const f = linked() ? null : await detect().catch(() => null);
  return { linked: linked(), name: w().name, url: w().url, state: linked() ? live.state : live.waiting ? 'waiting' : 'off', error: live.error,
    found: f ? { serverId: f.serverId, name: f.name, version: f.version } : null,
    // the question the user is asked: only for a server that was found here, is not linked and was not answered "no"
    offer: !!f && !live.waiting && !w().declined.includes(f.serverId) };
}
const set = (state, error = '') => { if (live.state !== state || live.error !== error) { live.state = state; live.error = error; emit('witbox'); } };

function store(at, r, name) {
  config.witbox = { ...w(), linked: true, serverId: String(r.serverId || at.serverId || ''), name: name || at.name || 'WitBox', socket: at.socket || '', url: String(r.url || at.url || ''), keySealed: seal(String(r.deviceKey)), linkId: String(r.linkId || ''), linkedAt: Date.now() };
  save(); live.waiting = null; emit('witbox'); loop();
}
/** The user said yes. `url`: a server on another computer, by its address; without it, the server found on this computer. */
export async function link({ url = '' } = {}) {
  if (linked()) throw fail(409, 'already linked');
  let at;
  if (url) { url = String(url).trim().replace(/\/+$/, ''); if (!/^https?:\/\//i.test(url)) url = 'https://' + url; const h = await ok({ url }, 'GET', '/mesh/v1/hello', undefined, { timeout: 8000 }).catch((e) => { throw fail(502, e.offline ? 'no WitBox server answered at that address (is Tailscale connected on this computer?)' : e.message, { code: e.code }); }); if (h.kind !== 'witbox') throw fail(400, 'that address is not a WitBox server'); at = { url, name: String(h.name || 'WitBox'), serverId: String(h.serverId || '') }; }
  else { at = await detect(true); if (!at) throw fail(404, 'no WitBox server was found on this computer'); }
  const dest = at.socket ? { socket: at.socket } : { url: at.url };
  const r = await ok(dest, 'POST', '/mesh/v1/link/request', { device: hello(), settings: control.snapshot() });
  if (r.state === 'approved' && r.deviceKey) { store(at, r, at.name); return { state: 'approved' }; }
  if (r.state !== 'waiting' || !r.linkId) throw fail(502, 'the server did not accept the request');
  // another computer: the owner approves in WitBox; the key is handed over once
  const mine = live.waiting = { linkId: r.linkId, name: at.name, since: Date.now() }; emit('witbox');
  (async () => {
    for (let i = 0; i < 320 && live.waiting === mine; i++) {
      await sleep(3000);
      const s = await ok(dest, 'GET', '/mesh/v1/link/status?id=' + encodeURIComponent(r.linkId)).catch(() => null);
      if (live.waiting !== mine) return;
      if (s?.state === 'approved' && s.deviceKey) return store(at, { ...s, linkId: r.linkId }, at.name);
      if (s?.state === 'denied') { live.waiting = null; live.error = 'denied'; emit('witbox'); emit('notify', { title: 'WitBox', body: config.lang === 'en' ? 'The link was not approved in WitBox.' : 'החיבור לא אושר ב-WitBox.' }); return; }
    }
    if (live.waiting === mine) { live.waiting = null; emit('witbox'); }
  })();
  return { state: 'waiting' };
}
/** The user said no: this server is not offered again (it can still be linked from Settings). */
export function decline(serverId) { if (serverId && !w().declined.includes(serverId)) { w().declined.push(String(serverId)); save(); } emit('witbox'); }
function drop(note) {
  config.witbox = { ...w(), linked: false, keySealed: null, linkId: '', socket: '', linkedAt: 0 }; save(); live.loop++; set('off', note || '');
  if (note) emit('notify', { title: 'WitBox', body: config.lang === 'en' ? 'This device is no longer linked to WitBox.' : 'המכשיר הזה כבר לא מחובר ל-WitBox.' });
}
/** The user ends the link from here. */
export async function leave() {
  const at = where(), key = keyOf(), id = w().serverId;
  if (at && key) await call(at, 'POST', '/mesh/v1/link/leave', {}, { key, timeout: 8000 }).catch(() => {});
  drop(''); if (id && !w().declined.includes(id)) { w().declined.push(id); save(); } // not asked again right after leaving
}

// ---- memory: asked when needed -------------------------------------------------------------------------------------------------------
const authed = (method, p, body, o = {}) => { const at = where(), key = keyOf(); if (!linked() || !at || !key) return Promise.reject(fail(409, 'not linked')); return ok(at, method, p, body, { key, ...o }); };
mesh.setServerLink({ linked, query: (b) => authed('POST', '/mesh/v1/memory/query', b), release: (b) => authed('POST', '/mesh/v1/memory/release', b), decision: (b) => authed('POST', '/mesh/v1/memory/decision', b) });

// ---- what the server hands over --------------------------------------------------------------------------------------------------------
const answer = (id, state, result) => authed('POST', '/mesh/v1/link/result', { id, state, result }).catch(() => {});
let taskChain = Promise.resolve();
const FREE = { device: ['name'], lang: true, models: ['mode', 'current'] }, PROTECTED = { device: ['role', 'kind'], permissions: true, inbound: true };

async function onSettings(item) {
  const patch = item.patch && typeof item.patch === 'object' ? item.patch : {}, refuse = (reason) => answer(item.id, 'refused', { reason });
  for (const [k, v] of Object.entries(patch)) {
    if (!(k in FREE) && !(k in PROTECTED)) return refuse('unknown:' + k);
    const sub = [...(Array.isArray(FREE[k]) ? FREE[k] : []), ...(Array.isArray(PROTECTED[k]) ? PROTECTED[k] : [])];
    if (sub.length) { if (!v || typeof v !== 'object') return refuse('unknown:' + k); const bad = Object.keys(v).find((x) => !sub.includes(x)); if (bad) return refuse(`unknown:${k}.${bad}`); }
  }
  if (item.auth && (item.auth.password != null || item.auth.method === 'password')) return refuse("the computer's password is never accepted through the server");
  let prot;
  try {
    prot = control.cleanProtected({ permissions: patch.permissions, inbound: patch.inbound, role: patch.device?.role, kind: patch.device?.kind });
    if (patch.models?.current != null && !providers.parse(patch.models.current)) throw new Error('unknown model');
    if (patch.models?.mode != null && !['auto', 'manual'].includes(patch.models.mode)) throw new Error('unknown mode');
  } catch (e) { return refuse(e.message); }
  const free = () => {
    if (patch.device?.name != null) config.device.name = String(patch.device.name).trim().slice(0, 40) || config.device.name;
    if (patch.lang != null) config.lang = patch.lang === 'en' ? 'en' : 'he';
    if (patch.models) providers.choice({ mode: patch.models.mode, current: patch.models.current });
    save();
  };
  if (control.isEmpty(prot)) { free(); return answer(item.id, 'done', { settings: control.snapshot() }); }
  // protected: confirmed on this device, by the device's own rule
  await answer(item.id, 'working', { needs: 'local-approval' });
  const summary = control.describe(prot), code = item.auth?.method === 'totp' ? String(item.auth.code || '') : '';
  const a = await policy.ask({ kind: 'witbox-settings', from: w().name || 'WitBox', summary, changes: prot, hasCode: !!code, secret: { code, summary } }, { timeoutMs: 10 * 60000 });
  if (a.decision !== 'allow') return refuse(a.decision === 'timeout' ? 'timeout' : 'declined on the device');
  try { free(); control.applyProtected(prot, (a.by ? a.by + ' + ' : '') + 'WitBox'); } catch (e) { return refuse(e.message); }
  return answer(item.id, 'done', { settings: control.snapshot() });
}
function onTask(item) {
  const text = String(item.text || '').slice(0, 8000), from = String(item.from || 'WitBox').slice(0, 40);
  if (!text) return answer(item.id, 'error', 'empty task');
  if (config.inbound.tasks === 'deny') return answer(item.id, 'refused', 'this device does not take work from outside');
  taskChain = taskChain.then(async () => {
    if (config.inbound.tasks !== 'allow') { const a = await policy.ask({ kind: 'peer-task', peerName: from, text: text.slice(0, 1000) }, { timeoutMs: 5 * 60000 }); if (a.decision !== 'allow') return answer(item.id, 'refused', a.decision === 'timeout' ? 'nobody approved it on the device' : 'the user declined it on the device'); }
    await answer(item.id, 'working');
    try { const out = await run('peer_witbox', text, { source: 'peer', peerName: 'WitBox', localOnly: !!item.localOnly }); await answer(item.id, 'done', String(out || '(done; no text)')); }
    catch (e) { await answer(item.id, 'error', String(e.message || e)); }
  }).catch(() => {});
}
function onItem(item) {
  if (!item || typeof item !== 'object') return;
  if (item.type === 'unlinked') return drop('unlinked');
  if (item.type === 'task') return onTask(item);
  if (item.type === 'settings') return onSettings(item).catch((e) => answer(item.id, 'error', String(e.message || e)));
  if (item.type === 'memory-query') {
    if (!config.inbound.memory) return answer(item.id, 'refused', 'this device does not answer memory questions');
    const ans = memory.answerFor(item.role || 'server', { q: String(item.q || '').slice(0, 500), keys: (item.keys || []).slice(0, 50) });
    return answer(item.id, 'done', { items: ans.items, held: ans.held.map((h) => { const i = memory.get(h.id); return { ...h, at: i.at, hash: mesh.hashOf(i.key, i.text) }; }) });
  }
  if (item.type === 'memory-decision') { const i = item.item; if (i?.key && i.text && i.scope !== 'device') memory.applyDecision(i); return; }
  if (item.type === 'revoked') { // another linked device was cut off in WitBox
    const id = String(item.deviceId || ''); if (!id || id === config.device.id) return;
    if (!config.security.revoked.some((r) => r.deviceId === id)) { config.security.revoked.push({ deviceId: id, node: item.node || null, name: String(item.name || '').slice(0, 60), at: Date.now(), by: 'witbox' }); if (config.peers[id]) config.peers[id].trusted = false; save(); emit('mesh'); }
  }
}

// ---- the channel: one request that stays open ---------------------------------------------------------------------------------------------
async function loop() {
  const me = ++live.loop; let back = 2000;
  while (linked() && me === live.loop) {
    const at = where(), key = keyOf();
    if (!at || !key) { set('offline', 'no address'); await sleep(15000); continue; }
    try {
      const r = await call(at, 'POST', '/mesh/v1/link/poll', { wait: 25, settings: control.snapshot(), online: true }, { key, timeout: 45000 });
      if (me !== live.loop) return;
      if (r.status === 401 && ['not-linked', 'revoked'].includes(r.json.code)) return drop(r.json.code);
      if (r.status >= 400) throw fail(r.status, r.json.error || 'HTTP ' + r.status);
      set('online'); back = 2000;
      for (const item of r.json.items || []) { try { onItem(item); } catch (e) { if (process.env.WITMESH_DEBUG) console.error('witbox item:', e); } }
    } catch (e) {
      if (me !== live.loop) return;
      set('offline', e.offline ? 'the server does not answer' : String(e.message || e)); // WitBox is off: this agent goes on working alone
      await sleep(back); back = Math.min(60000, back * 2);
    }
  }
}
/** Called once at start. runAgent: agent.send. */
export function start(runAgent) {
  run = runAgent;
  if (linked()) loop();
  // a server that appears later (or is started later) is noticed; the interface then asks the user
  const t = setInterval(async () => { if (linked()) return; const before = !!found; await detect(true).catch(() => null); if (!!found !== before) emit('witbox'); }, 60000); t.unref?.();
  detect(true).then((f) => { if (f) emit('witbox'); }).catch(() => {});
}
export const _test = { call, infoFile };
