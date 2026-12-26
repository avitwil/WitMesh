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
//  - "link v1.1" (sections 7 and 8 of the contract): a task from WitBox can be stopped from there (and from this window),
//    WitBox sees the answer while it is written, and the conversation with WitBox is ONE conversation here (CONV) that the
//    user can open in this window: what is said there on either side reaches the other.
//  - "link v1.2" (section 9): this agent is one of WitBox's team of bots. It sees the bots, hands one of them a message
//    and gets its reply (bots / askBot below, the tools bots_list and bot_ask); a WitBox bot reaches it with a task that
//    says which bot asks. A teammate's message never carries the user's authority: this device's rule for work from
//    outside and every approval stay as they are. A stop travels with the work, and a request does not go round in a loop.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import { config, save, emit, bus, fileOf, readJson, writeAtomic, VERSION, WIN } from './store.mjs';
import { mask } from './engine/errors.mjs';
import { seal, open } from './vault.mjs';
import * as policy from './policy.mjs';
import * as memory from './memory.mjs';
import * as mesh from './mesh.mjs';
import * as control from './control.mjs';
import * as providers from './providers.mjs';

/** The one conversation this device keeps with its WitBox server. */
export const CONV = 'peer_witbox';
const CAPS = ['memory', 'task', 'settings', 'cancel', 'progress', 'chat', 'bots'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fail = (status, message, extra) => Object.assign(new Error(message), { status, ...extra });
const infoFile = () => path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'witbox', 'server.json');
const hello = () => ({ proto: 1, kind: config.device.kind, version: VERSION, caps: CAPS, device: { id: config.device.id, name: config.device.name, role: config.device.role, os: config.device.os } });

// ---- one request to the server: over its own socket on this computer, or to its address ------------------------------------
// A server on another computer is reached through this agent's own built-in Tailscale node when it is up (a phone has
// no other way onto the tailnet; a computer may also have Tailscale installed, and then the plain way works too).
async function call(where, method, p, body, o = {}) {
  const door = where.url ? mesh.tailnetDoor() : null;
  if (door) {
    let u; try { u = new URL(p, where.url); } catch { throw fail(400, 'the address is not valid'); }
    if (/^https?:$/.test(u.protocol)) {
      const r = await call0({ url: `http://127.0.0.1:${door.port}` }, method, `/serve/${u.protocol.slice(0, -1)}/${u.host}${u.pathname}${u.search}`, body, { ...o, extra: { 'x-wm-secret': door.secret } }).catch(() => null);
      if (r && !r.refused) return r;
    }
  }
  return call0(where, method, p, body, o);
}
function call0(where, method, p, body, { key = '', timeout = 15000, signal, extra = {} } = {}) {
  return new Promise((done, bad) => {
    const data = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const headers = { accept: 'application/json', ...(data ? { 'content-type': 'application/json', 'content-length': data.length } : {}), ...(key ? { authorization: 'Bearer ' + key } : {}), ...extra };
    let req;
    if (where.socket) req = http.request({ socketPath: where.socket, path: p, method, headers });
    else { let u; try { u = new URL(p, where.url); } catch { return bad(fail(400, 'the address is not valid')); } if (!/^https?:$/.test(u.protocol)) return bad(fail(400, 'the address is not valid')); req = (u.protocol === 'https:' ? https : http).request(u, { method, headers }); }
    const t = setTimeout(() => req.destroy(new Error('timeout')), timeout);
    signal?.addEventListener('abort', () => req.destroy(new Error('stopped')), { once: true });
    req.on('error', (e) => { clearTimeout(t); bad(Object.assign(e, { offline: true })); });
    req.on('response', (res) => { let raw = ''; res.setEncoding('utf8'); res.on('data', (c) => { if (raw.length < 4e6) raw += c; }); res.on('end', () => { clearTimeout(t); let json = {}; try { json = JSON.parse(raw); } catch {} done({ status: res.statusCode, json, refused: res.headers['x-wm-refused'] === '1' }); }); });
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
let ag = null; // the agent (agent.mjs), given at start
let serverCaps = new Set(); // what the server said it knows of link v1.1
const can = (c) => serverCaps.has(c);
const w = () => config.witbox;
const where = () => (w().socket && fs.existsSync(w().socket) ? { socket: w().socket } : w().url ? { url: w().url } : null);
const keyOf = () => (w().keySealed ? open(w().keySealed) : '');
export const linked = () => !!w().linked;
export async function status() {
  const f = linked() ? null : await detect().catch(() => null);
  return { linked: linked(), conv: CONV, name: w().name, url: w().url, state: linked() ? live.state : live.waiting ? 'waiting' : 'off', error: live.error,
    found: f ? { serverId: f.serverId, name: f.name, version: f.version } : null,
    // the question the user is asked: only for a server that was found here, is not linked and was not answered "no"
    offer: !!f && !live.waiting && !w().declined.includes(f.serverId) };
}
const set = (state, error = '') => { if (live.state !== state || live.error !== error) { live.state = state; live.error = error; emit('witbox'); } };

function store(at, r, name) {
  config.witbox = { ...w(), linked: true, serverId: String(r.serverId || at.serverId || ''), name: name || at.name || 'WitBox', socket: at.socket || '', url: String(r.url || at.url || ''), keySealed: seal(String(r.deviceKey)), linkId: String(r.linkId || ''), linkedAt: Date.now() };
  save(); live.waiting = null; chatReset(); emit('witbox'); loop();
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
  config.witbox = { ...w(), linked: false, keySealed: null, linkId: '', socket: '', linkedAt: 0 }; save(); live.loop++; serverCaps = new Set(); for (const t of tasks.values()) stopTask(t); set('off', note || '');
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
const answer = (id, state, result) => authed('POST', '/mesh/v1/link/result', { id, state, result }).catch(() => undefined); // → the server's answer; undefined when it did not answer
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
// ---- work from WitBox: one task at a time, in the one conversation with WitBox ------------------------------------------------------------
const tasks = new Map(); // task id -> { id, state: queued | asking | running, ctl, cancelled, parts, live, tools, okAt, at, timer }
let active = null;       // the task whose turn runs in CONV now
let skew = 0;            // the server's clock minus this one's (the last task told it)
const soFar = (t) => [...t.parts, t.live].filter((x) => x && x.trim()).join('\n\n').slice(0, 20000);
/** Stop a task wherever it is: in the line, waiting for a yes here, while the model writes, in the middle of an action. */
function stopTask(t) {
  if (t.cancelled) return; t.cancelled = true; t.ctl.abort();
  if (t.state === 'running' && active === t) ag.stop(CONV);
  else if (t.state === 'queued') { t.answered = true; stoppedAnswer(t); } // still in line behind another task: answered now, and it never starts
}
const stoppedAnswer = (t) => (can('cancel') ? answer(t.id, 'stopped', soFar(t)) : answer(t.id, 'error', config.lang === 'en' ? 'Stopped on the device.' : 'נעצר במכשיר.'));
// What WitBox is shown while the task runs: the whole answer so far and the actions, at most twice a second.
function post(t) {
  clearTimeout(t.timer); t.timer = null; if (!tasks.has(t.id) || t.cancelled) return; t.at = Date.now();
  answer(t.id, 'working', can('progress') ? { text: soFar(t), tools: t.tools.slice(-40) } : undefined).then((r) => {
    if (r?.ok === false) return stopTask(t);            // nobody waits for this task any more (stopped there, timed out, the server restarted)
    if (r) t.okAt = Date.now(); else if (Date.now() - t.okAt > 30 * 60000) stopTask(t); // half an hour without a listener
  });
}
const progress = (t) => { if (can('progress') && !t.timer) t.timer = setTimeout(() => post(t), Math.max(0, 500 - (Date.now() - t.at))); };
const titleOf = (ev) => { const v = Object.values(ev.input || {}).find((x) => typeof x === 'string' && x.trim()); return mask(v ? String(v) : ev.name).replace(/\s+/g, ' ').trim().slice(0, 100) || ev.name; };
bus.on('event', (e) => {
  if (e.type !== 'chat' || e.conv !== CONV) return; const t = active, ev = e.ev;
  if (!t) { if (ev.kind === 'done') report(); return; } // a turn the user wrote here, in this window, has ended: WitBox is told
  if (ev.kind === 'delta') t.live += ev.text;
  else if (ev.kind === 'assistant') { t.parts.push(ev.text); t.live = ''; }
  else if (ev.kind === 'tool') t.tools.push({ id: String(ev.id), name: String(ev.name), title: titleOf(ev), state: 'run' });
  else if (ev.kind === 'tool_result') { const x = t.tools.find((y) => y.id === ev.id); if (x) x.state = ev.isError ? 'error' : 'done'; }
  else return;
  progress(t);
});
function onTask(item) {
  const text = String(item.text || '').slice(0, 8000), from = String(item.from || 'WitBox').slice(0, 40);
  if (!text) return answer(item.id, 'error', 'empty task');
  if (config.inbound.tasks === 'deny') return answer(item.id, 'refused', 'this device does not take work from outside');
  if (tasks.has(item.id)) return;
  const bot = item.source === 'bot' ? String(item.fromBot?.name || from).replace(/\p{C}/gu, ' ').trim().slice(0, 60) || 'a bot' : '';
  const t = { id: item.id, state: 'queued', ctl: new AbortController(), cancelled: false, parts: [], live: '', tools: [], okAt: Date.now(), at: 0, timer: null, bot, depth: Math.max(0, Number(item.depth) || 0) };
  tasks.set(t.id, t);
  if (Number(item.at) > 0) { skew = Number(item.at) - Date.now(); chatSeen(item.msgId, Number(item.at)); }
  taskChain = taskChain.then(() => runTask(t, item, text, from)).catch(() => {}).finally(() => { clearTimeout(t.timer); tasks.delete(t.id); if (active === t) active = null; });
}
async function runTask(t, item, text, from) {
  if (t.cancelled) return t.answered ? null : stoppedAnswer(t);
  if (config.inbound.tasks !== 'allow') {
    t.state = 'asking';
    const a = await policy.ask({ kind: 'peer-task', peerName: from, via: 'witbox', bot: t.bot, text: text.slice(0, 1000) }, { timeoutMs: 5 * 60000, signal: t.ctl.signal }); // a stop from WitBox closes the card
    if (t.cancelled) return stoppedAnswer(t);
    if (a.decision !== 'allow') return answer(item.id, 'refused', a.decision === 'timeout' ? 'nobody approved it on the device' : 'the user declined it on the device');
  }
  const r0 = await answer(t.id, 'working'); if (r0?.ok === false) return; // it was stopped there meanwhile
  // the user may be writing in this same conversation, in this window: the task waits for that turn to end
  while (ag.isRunning(CONV) && !t.cancelled) await sleep(150);
  if (t.cancelled) return stoppedAnswer(t);
  const dialog = ['chat', 'voice'].includes(item.source) || (item.source == null && from === 'WitBox'), track = {};
  const beat = setInterval(() => post(t), 20000); beat.unref?.();
  t.state = 'running'; active = t;
  try {
    const out = await ag.send(CONV, text, { source: 'peer', peerName: 'WitBox', localOnly: !!item.localOnly, dialog, teammate: t.bot, tag: { origin: 'witbox' }, user: { ...(item.msgId ? { wb: String(item.msgId) } : {}), ...(t.bot ? { bot: t.bot } : {}) }, track });
    active = null; clearInterval(beat); clearTimeout(t.timer); t.timer = null;
    if (track.stopped || t.cancelled) { t.cancelled = true; await stoppedAnswer(t); } // stopped from WitBox, or with Stop in this window
    else { const r = await answer(t.id, 'done', String(out || '(done; no text)')); if (r?.msgId) chatSeen(r.msgId); }
  } catch (e) { active = null; await answer(t.id, 'error', String(e.message || e)); }
  finally { clearInterval(beat); const st = chat(); st.after = Math.max(st.after, Date.now() + skew + 1000); chatSave(); } // what WitBox wrote about this task is already here
}

// ---- the team: WitBox's bots, seen and asked from here (section 9) ------------------------------------------------------------------------------
const teamOk = () => { if (!linked()) throw fail(409, 'this device is not linked to a WitBox server'); if (!can('bots')) throw fail(409, live.state === 'online' ? 'the WitBox server this device is linked to does not offer its bots to the agent yet (it needs an update)' : 'the WitBox server does not answer right now'); };
/** The bots of the WitBox server (not this agent's own). */
export async function bots() { teamOk(); const r = await authed('GET', '/mesh/v1/bots'); return Array.isArray(r.bots) ? r.bots : []; }
const WHY = { 'no-bot': 'there is no such bot on the WitBox server', loop: 'that bot is already part of this request (it is waiting for an answer from here), so it cannot be asked again', depth: 'this request already passed between bots twice; it cannot be handed on again', busy: 'this device already has four questions open with bots; wait for one to end', 'no-task': 'the request this belongs to is not running any more' };
/** Hand a WitBox bot a message and wait for its reply → { text, bot }. ctx: the turn that asks (its conversation and its stop signal). */
export async function askBot(bot, text, ctx = {}) {
  teamOk();
  const t = ctx.conv === CONV && active && !ctx.own ? active : null;        // asked while working on a task from WitBox: the question belongs to it
  if (t && t.depth >= 2) throw fail(409, WHY.depth, { code: 'depth' });
  const gone = () => Object.assign(new Error('stopped'), { name: 'AbortError' });
  if (ctx.signal?.aborted) throw gone();
  const a = await authed('POST', '/mesh/v1/bots/ask', { bot: String(bot), text: String(text).slice(0, 20000), ...(t ? { task: t.id } : {}) }).catch((e) => { throw fail(e.status || 502, WHY[e.code] || (e.offline ? 'the WitBox server does not answer right now' : e.message), { code: e.code }); });
  const name = String(a.bot?.name || bot), id = String(a.askId || ''); if (!id) throw fail(502, 'the server did not take the question');
  const stop = () => authed('POST', '/mesh/v1/bots/ask/stop', { id }).catch(() => {}); // this turn was stopped: the bot's work for the question stops too
  for (let misses = 0, t0 = Date.now(); Date.now() - t0 < 31 * 60000;) {
    if (ctx.signal?.aborted) { await stop(); throw gone(); }
    const r = await authed('GET', `/mesh/v1/bots/ask?id=${encodeURIComponent(id)}&wait=20`, undefined, { timeout: 40000, signal: ctx.signal }).catch((e) => ({ failed: e }));
    if (ctx.signal?.aborted) { await stop(); throw gone(); }
    if (r.failed) { if (r.failed.status && r.failed.status < 500) throw fail(r.failed.status, r.failed.message); if (++misses > 20) throw fail(502, 'the WitBox server stopped answering'); await sleep(Math.min(15000, 1000 * misses)); continue; }
    misses = 0;
    if (r.state === 'done') return { text: String(r.text || ''), bot: name };
    if (r.state === 'stopped') throw fail(409, `${name} was stopped before it answered`, { code: 'stopped' });
    if (r.state === 'error') throw fail(502, `${name} could not answer: ${String(r.text || 'an error').slice(0, 600)}`);
  }
  await stop(); throw fail(504, `${name} did not answer in time`);
}

// ---- one conversation on both sides -----------------------------------------------------------------------------------------------------------
// seen: ids of WitBox's messages this copy already holds · after: the server's time of the newest of them · sentAt: this
// device's time of the newest message it reported · clear: this copy was emptied here and WitBox was not told yet
let chatState = null;
const chatFile = () => fileOf('witbox-chat.json');
function chat() { if (!chatState) { const r = readJson(chatFile(), {}) || {}; chatState = { seen: Array.isArray(r.seen) ? r.seen.map(String) : [], after: Number(r.after) || 0, sentAt: Number(r.sentAt) || 0, clear: !!r.clear }; } return chatState; }
const chatSave = () => { try { writeAtomic(chatFile(), JSON.stringify(chat())); } catch {} };
function chatSeen(id, at = 0) { const st = chat(); if (id && !st.seen.includes(String(id))) { st.seen.push(String(id)); if (st.seen.length > 3000) st.seen.splice(0, st.seen.length - 3000); } if (at > st.after) st.after = at; chatSave(); }
function chatReset() { chatState = { seen: [], after: 0, sentAt: Date.now(), clear: false }; chatSave(); } // a new link: what was said here before it stays here
const plain = (m) => (m.content || []).filter((p) => p.type === 'text' && p.text).map((p) => p.text).join('\n\n');
/** The turns of this conversation that were written on this device (in its window) and WitBox has not heard of yet. */
function unsent() {
  const st = chat(), out = []; let mine = false, last = null;
  for (const m of ag.history(CONV)) {
    if (m.role === 'user') { mine = !m.origin && ['chat', 'voice'].includes(m.source); last = null; if (mine && m.at > st.sentAt) out.push({ id: m.mid || 'm_' + m.at, role: 'user', text: plain(m).slice(0, 20000), at: m.at, source: m.source }); }
    else if (m.role === 'assistant' && mine && !m.origin && m.at > st.sentAt) { const x = plain(m); if (!x) continue;
      if (last) { last.text = (last.text + '\n\n' + x).slice(0, 20000); last.at = m.at; last.id = m.mid || 'm_' + m.at; } // one turn's answer is one message
      else out.push(last = { id: m.mid || 'm_' + m.at, role: 'assistant', text: x.slice(0, 20000), at: m.at, source: 'chat' }); }
  }
  return out.filter((x) => x.text);
}
let reporting = Promise.resolve(), dirty = false;
/** Tell WitBox what was said in this conversation on the device. Tried again when the server is back. */
function report() {
  dirty = true;
  return (reporting = reporting.then(async () => {
    if (!linked() || !can('chat') || !ag || ag.isRunning(CONV)) return;
    const st = chat();
    if (st.clear) { await authed('POST', '/mesh/v1/link/chat', { cleared: true }); st.clear = false; chatSave(); }
    const all = unsent();
    for (let i = 0; i < all.length; i += 50) { const part = all.slice(i, i + 50); await authed('POST', '/mesh/v1/link/chat', { messages: part }); st.sentAt = Math.max(st.sentAt, ...part.map((m) => m.at)); chatSave(); }
    dirty = false;
  }).catch(() => {}));
}
/** What was said in WitBox while this device was away (or before it held anything) is added to this copy. */
async function catchUp() {
  if (!linked() || !can('chat') || !ag) return;
  const st = chat(); let added = 0;
  if (!st.after) st.after = Math.max(0, ...ag.history(CONV).map((m) => m.at || 0)); // the newest message this copy holds
  for (let i = 0; i < 20; i++) {
    const r = await authed('GET', `/mesh/v1/link/chat?after=${Math.floor(st.after)}&limit=200`); const list = Array.isArray(r.messages) ? r.messages : [];
    for (const m of list) {
      const at = Number(m.at) || 0, id = String(m.id || ''), x = typeof m.text === 'string' ? m.text.slice(0, 20000) : '';
      if (at > st.after) st.after = at;
      if (!id || m.deviceMsgId || st.seen.includes(id) || !x || !['user', 'assistant'].includes(m.role)) continue; // this device said it, or holds it already
      st.seen.push(id); ag.add(CONV, { role: m.role, content: [{ type: 'text', text: x }], origin: 'witbox', wb: id, ...(m.role === 'user' ? { source: 'peer' } : {}), at: at || Date.now() }); added++;
    }
    chatSave(); if (!r.more || !list.length) break;
  }
  if (added) ag.reload(CONV);
}
/** The user emptied this conversation here: WitBox empties the bot's chat too. */
export function cleared() { if (!linked()) return; const st = chat(); st.seen = []; st.sentAt = Date.now(); st.clear = true; chatSave(); report(); }
function onCleared() { // emptied in WitBox: this copy is emptied too
  for (const t of tasks.values()) stopTask(t); ag.stop(CONV);
  setTimeout(() => { ag.clear(CONV); const st = chat(); st.seen = []; st.sentAt = Date.now(); st.clear = false; chatSave(); ag.reload(CONV); }, ag.isRunning(CONV) ? 600 : 0);
}
/** Coming (back) to the server: what it knows of link v1.1, then both copies of the conversation are made equal. */
async function arrive() {
  const at = where(); if (!at) return;
  const h = await ok(at, 'GET', '/mesh/v1/hello', undefined, { timeout: 8000 }).catch((e) => { throw Object.assign(e, { offline: true }); }); serverCaps = new Set(Array.isArray(h.caps) ? h.caps.map(String) : []);
  catchUp().catch(() => {}).then(() => report());
}
function onItem(item) {
  if (!item || typeof item !== 'object') return;
  if (item.type === 'unlinked') return drop('unlinked');
  if (item.type === 'task') return onTask(item);
  if (item.type === 'cancel') { const t = tasks.get(item.id); if (t) stopTask(t); return; } // a task that already ended: nothing to stop
  if (item.type === 'chat-cleared') return onCleared();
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
      if (live.state !== 'online') { await arrive(); if (me !== live.loop) return; set('online'); }
      const r = await call(at, 'POST', '/mesh/v1/link/poll', { wait: 25, settings: control.snapshot(), online: true, caps: CAPS }, { key, timeout: 45000 });
      if (me !== live.loop) return;
      if (r.status === 401 && ['not-linked', 'revoked'].includes(r.json.code)) return drop(r.json.code);
      if (r.status >= 400) throw fail(r.status, r.json.error || 'HTTP ' + r.status);
      set('online'); back = 2000; if (dirty) report();
      for (const item of r.json.items || []) { try { onItem(item); } catch (e) { if (process.env.WITMESH_DEBUG) console.error('witbox item:', e); } }
    } catch (e) {
      if (me !== live.loop) return;
      set('offline', e.offline ? 'the server does not answer' : String(e.message || e)); // WitBox is off: this agent goes on working alone
      await sleep(back); back = Math.min(60000, back * 2);
    }
  }
}
/** Called once at start. runAgent: agent.send. */
export function start(agent) {
  ag = typeof agent === 'function' ? { send: agent, stop: () => false, isRunning: () => false, history: () => [], add() {}, clear() {}, reload() {} } : agent;
  if (linked()) loop();
  // a server that appears later (or is started later) is noticed; the interface then asks the user
  const t = setInterval(async () => { if (linked()) return; const before = !!found; await detect(true).catch(() => null); if (!!found !== before) emit('witbox'); }, 60000); t.unref?.();
  detect(true).then((f) => { if (f) emit('witbox'); }).catch(() => {});
}
export const _test = { call, infoFile, tasks, chat };
