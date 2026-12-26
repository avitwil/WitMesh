// Devices of one user talking to each other. One agent needs none of this. From the second device on, the agents talk
// DIRECTLY, and only over Tailscale, inside the same Tailscale account: the sidecar (net/, Tailscale built in) is the
// only way in or out, and it tells us which Tailscale node a request came from — a caller cannot choose that.
//
//   seen     — a device of the same account that answered /hello. It can do nothing yet.
//   trusted  — the user approved its joining on a device that was already in. Only trusted devices may ask for memory
//              or work, and each device still decides what it lets others ask (config.inbound).
//   revoked  — a lost device: refused on the way in, never called on the way out.
//
// What never crosses: the model provider's key, vault.key, device-scope memory, whole memory files.
// Protocol: JSON over HTTP under /mesh/v1 (proto 1). A device says what kind it is (desktop | server; later android,
// witbox) and what it can do (caps), so new kinds of device can join without changing the ones that exist.
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { config, save, emit, uid, DATA, ROOT, WIN, VERSION, trustedPeers, isRevoked } from './store.mjs';
import { seal, open } from './vault.mjs';
import * as totp from './totp.mjs';
import * as memory from './memory.mjs';
import * as policy from './policy.mjs';

export const PROTO = 1, PORT = 8765;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hello = () => ({ proto: PROTO, version: VERSION, deviceId: config.device.id, name: config.device.name, role: config.device.role, kind: config.device.kind, os: config.device.os, caps: ['memory', 'task', 'approve'] });
export const hashOf = (key, text) => crypto.createHash('sha256').update(key + '\n' + String(text).trim().replace(/\s+/g, ' ').toLowerCase()).digest('hex').slice(0, 24);

// ---- transport: the sidecar. Tests put a stand-in here. ------------------------------------------------------------------
// { status() → { state, authUrl, self }, peers() → [{ node, name, addr, os, online }], request(addr, method, path, body) → { status, json } }
let transport = null, sidecar = null;
// The link to a WitBox server (witbox.mjs) takes part in memory like one more device: { linked(), query, release, decision }.
let serverLink = null;
export const setServerLink = (l) => { serverLink = l; };
const SERVER = { id: 'witbox', name: 'WitBox', server: true };
export const setTransport = (t) => { transport = t; };
export const sidecarSecret = crypto.randomBytes(24).toString('hex');
const binary = () => process.env.WITMESH_NET_BIN || path.join(ROOT, 'net', 'bin', `witmesh-net-${WIN ? 'windows' : 'linux'}-${process.arch === 'arm64' ? 'arm64' : 'amd64'}${WIN ? '.exe' : ''}`);

function realTransport(ctl) {
  const call = async (p, opt = {}) => { const r = await fetch(`http://127.0.0.1:${ctl}${p}`, { ...opt, headers: { 'x-wm-secret': sidecarSecret, 'content-type': 'application/json', ...opt.headers }, signal: AbortSignal.timeout(opt.timeout || 20000) }); let json = null; try { json = await r.json(); } catch {} return { status: r.status, json }; };
  return {
    status: async () => (await call('/status')).json,
    peers: async () => (await call('/peers')).json || [],
    logout: async () => call('/logout', { method: 'POST' }),
    request: (addr, method, p, body, timeout) => call(`/dial/${addr}${p}`, { method, body: body == null ? undefined : JSON.stringify(body), timeout }),
  };
}
/** Start the built-in Tailscale node. backendPort: where our mesh listener is (loopback). */
export async function start(backendPort) {
  if (transport || !config.mesh.enabled) return;
  const bin = process.env.WITMESH_NET_BIN || binary();
  if (!fs.existsSync(bin)) { emit('mesh', { error: 'the network component is missing: ' + bin }); return; }
  const ctl = await new Promise((res) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
  const dir = path.join(DATA, 'net'); fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  sidecar = spawn(bin, ['--dir', dir, '--hostname', 'witmesh-' + config.device.name.toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 40), '--ctl', `127.0.0.1:${ctl}`, '--backend', `http://127.0.0.1:${backendPort}`, '--port', String(PORT), ...(process.env.WITMESH_NET_NETWORK_FILE ? ['--network-file', process.env.WITMESH_NET_NETWORK_FILE] : [])],
    { env: { ...process.env, WITMESH_NET_SECRET: sidecarSecret }, stdio: ['pipe', 'ignore', 'pipe'], windowsHide: true }); // it leaves when our end of its stdin closes
  sidecar.stderr.on('data', (d) => { if (process.env.WITMESH_DEBUG) process.stderr.write('[net] ' + d); });
  sidecar.on('exit', (code) => { sidecar = null; transport = null; ctlPort = 0; emit('mesh', { stopped: code }); });
  transport = realTransport(ctl); ctlPort = ctl;
  process.on('exit', () => { try { sidecar?.kill(); } catch {} });
}
export function stop() { try { sidecar?.kill(); } catch {} sidecar = null; transport = null; ctlPort = 0; }
let ctlPort = 0;
/** Where a request to a server of the same owner on the tailnet goes when the built-in node is up: through it (witbox.mjs). */
export const tailnetDoor = () => (sidecar && ctlPort ? { port: ctlPort, secret: sidecarSecret } : null);
export async function enable(on, backendPort) { config.mesh.enabled = !!on; save(); if (on) await start(backendPort); else stop(); }

export async function status() {
  if (!config.mesh.enabled) return { state: 'off' };
  if (!transport) return { state: 'unavailable' };
  try { return (await transport.status()) || { state: 'starting' }; } catch { return { state: 'starting' }; }
}

// ---- finding the user's other devices ---------------------------------------------------------------------------------------
let online = new Map(); // deviceId -> addr
export async function discover() {
  if (!transport) return [];
  const st = await status(); if (st.state !== 'running') return [];
  const peers = (await transport.peers().catch(() => [])).filter((p) => p.online !== false);
  const now = new Map();
  await Promise.all(peers.map(async (p) => {
    const r = await transport.request(p.addr, 'GET', '/mesh/v1/hello', null, 6000).catch(() => null), h = r?.json;
    if (r?.status !== 200 || !h?.deviceId || h.proto !== PROTO || h.deviceId === config.device.id) return;
    if (isRevoked(h.deviceId, p.node)) return;
    const known = config.peers[h.deviceId];
    if (known?.trusted && known.node && known.node !== p.node) return; // a trusted device's name on another Tailscale node: not it
    config.peers[h.deviceId] = { ...known, name: h.name, role: h.role, kind: h.kind, os: h.os, node: p.node, addr: p.addr, trusted: !!known?.trusted, firstSeen: known?.firstSeen || Date.now(), lastSeen: Date.now() };
    now.set(h.deviceId, p.addr);
  }));
  const changed = now.size !== online.size || [...now.keys()].some((k) => !online.has(k)); online = now;
  if (changed) { save(); emit('mesh'); flushOutbox().catch(() => {}); }
  return devices(false);
}
export async function devices(refresh = true) {
  if (refresh && transport) await discover().catch(() => {});
  return Object.entries(config.peers).filter(([id, p]) => !isRevoked(id, p.node)).map(([id, p]) => ({ id, name: p.name, role: p.role, kind: p.kind, os: p.os, trusted: !!p.trusted, online: online.has(id), lastSeen: p.lastSeen }));
}
const outward = () => { if (config.device.kind === 'server') throw new Error('this device is a server: it receives work and does not ask other devices'); if (!transport) throw new Error('the connection between devices is off'); };
const peerCall = async (id, method, p, body, timeout) => { const addr = online.get(id) || config.peers[id]?.addr; if (!addr) throw new Error('that device is not reachable'); const r = await transport.request(addr, method, p, body, timeout); if (r.status !== 200) throw Object.assign(new Error(r.json?.error || 'the other device answered ' + r.status), { status: r.status }); return r.json; };
const reachable = () => trustedPeers().filter((p) => online.has(p.id));

// ---- joining -------------------------------------------------------------------------------------------------------------------
/** Ask a device that is already in to let this one join. The user approves THERE. */
export async function join(deviceId) {
  if (!transport) throw new Error('the connection between devices is off');
  const { pairId } = await peerCall(deviceId, 'POST', '/mesh/v1/pair/request', { device: hello() });
  for (let i = 0; i < 150; i++) {
    await sleep(i < 5 ? 300 : 2000);
    const s = await peerCall(deviceId, 'GET', '/mesh/v1/pair/status?id=' + pairId).catch(() => ({ state: 'waiting' }));
    if (s.state === 'denied') throw new Error('the other device declined');
    if (s.state === 'approved') {
      config.peers[deviceId].trusted = true; config.peers[deviceId].joinedAt = Date.now();
      if (s.totp) { config.security.totpSealed = seal(s.totp); config.security.totpConfirmed = true; }
      save(); emit('mesh'); return { ok: true };
    }
  }
  throw new Error('nobody approved on the other device in time');
}
const pairs = new Map(), approvals = new Map(), tasks = new Map(), tickets = new Map();
export const totpSecret = () => (config.security.totpSealed ? open(config.security.totpSealed) : null);
/** Make the shared authenticator secret (first time a second device joins). The user confirms it with a code. */
export function ensureTotp() { if (!config.security.totpSealed) { config.security.totpSealed = seal(totp.newSecret()); config.security.totpConfirmed = false; save(); } return totpSecret(); }
export function confirmTotp(code) { if (!totp.verify(totpSecret(), code)) return false; config.security.totpConfirmed = true; save(); return true; }

// ---- memory between devices ------------------------------------------------------------------------------------------------------
async function takeFrom(peer, ans, ctx, out) {
  const r = memory.takeIn(ans.items, peer); out.adopted.push(...r.adopted); out.conflicts.push(...r.conflicts);
  // items the other device holds back: ones we already have the same text of need nothing
  const held = (ans.held || []).filter((h) => { const mine = memory.byKey(h.key, 'user'); return !(mine && hashOf(mine.key, mine.text) === h.hash); });
  if (!held.length) return;
  out.held += held.length;
  const a = await policy.ask({ kind: 'memory-release', peerName: peer.name, peer: peer.id, items: held.map((h) => ({ key: h.key, topics: h.topics, why: h.why })), conv: ctx?.conv }, { signal: ctx?.signal, timeoutMs: 5 * 60000 });
  if (a.decision !== 'allow') return;
  const body = { ticket: ans.ticket, ids: held.map((h) => h.id) };
  const rel = await (peer.server ? serverLink.release(body) : peerCall(peer.id, 'POST', '/mesh/v1/memory/release', body)).catch(() => null);
  if (!rel) return;
  out.released += rel.items.length;
  const r2 = memory.takeIn(rel.items, peer); out.adopted.push(...r2.adopted); out.conflicts.push(...r2.conflicts);
}
/** "Check with the others": ask every reachable trusted device what it knows about q (or exact keys). */
export async function askPeersMemory(q, ctx, keys = []) {
  const out = { adopted: [], conflicts: [], held: 0, released: 0, asked: 0 };
  if (config.device.kind !== 'server' && transport) {
    await discover().catch(() => {});
    for (const peer of reachable()) {
      const ans = await peerCall(peer.id, 'POST', '/mesh/v1/memory/query', { role: config.device.role, q, keys }, 15000).catch(() => null);
      if (!ans) continue; out.asked++;
      await takeFrom(peer, ans, ctx, out);
    }
  }
  if (serverLink?.linked()) { // the WitBox server this device is linked to: asked like a device, never synchronised
    const ans = await serverLink.query({ role: config.device.role, q, keys }).catch(() => null);
    if (ans) { out.asked++; out.notes = ans.notes || []; await takeFrom(SERVER, ans, ctx, out); }
  }
  return out;
}
/** After saving a user-scope item here: does another device hold a different answer for the same key? */
export async function checkKey(item) {
  const conflicts = [], peers = [];
  if (config.device.kind !== 'server' && transport) { await discover().catch(() => {}); peers.push(...reachable()); }
  if (serverLink?.linked()) peers.push(SERVER);
  for (const peer of peers) {
    const q = { role: config.device.role, q: '', keys: [item.key] };
    const ans = await (peer.server ? serverLink.query(q) : peerCall(peer.id, 'POST', '/mesh/v1/memory/query', q, 15000)).catch(() => null);
    if (!ans) continue;
    for (const r of ans.items) if (r.key === item.key && hashOf(r.key, r.text) !== hashOf(item.key, item.text)) conflicts.push(memory.raise(item, r, peer));
    for (const h of ans.held || []) if (h.key === item.key && h.hash !== hashOf(item.key, item.text)) conflicts.push(memory.raise(item, { text: '', at: h.at, device: peer.id, deviceName: peer.name, hidden: true }, peer));
  }
  return { conflicts };
}
// A decision the other device was not there to hear waits here and is sent when it is seen again.
async function flushOutbox() {
  const box = (config.outbox ||= []); if (!box.length) return;
  for (const o of [...box]) { if (!online.has(o.peer)) continue; try { await peerCall(o.peer, 'POST', o.path, o.body); box.splice(box.indexOf(o), 1); } catch {} }
  save();
}
export async function resolveConflict(id, choice, text) {
  const c = memory.getConflict(id); if (!c) throw new Error('no such conflict');
  if (choice === 'theirs' && !c.theirs.text) throw new Error('the other device did not share its answer (it is marked sensitive there); type the right answer instead');
  const item = memory.resolve(id, choice, text), body = { item: memory.pub(item) };
  (config.outbox ||= []).push(...trustedPeers().map((p) => ({ peer: p.id, path: '/mesh/v1/memory/decision', body }))); save();
  await flushOutbox().catch(() => {});
  if (serverLink?.linked()) serverLink.decision(body).catch(() => {}); // the server tells the other linked devices
  return { item, pending: (config.outbox || []).filter((o) => o.body.item?.key === item.key).map((o) => o.peer) };
}

// ---- work on another device ---------------------------------------------------------------------------------------------------------
export async function askDevice(name, request, ctx = {}) {
  outward(); await discover().catch(() => {});
  const peer = trustedPeers().find((p) => p.name.toLowerCase() === String(name).toLowerCase() || p.id === name);
  if (!peer) throw new Error(`no joined device is called "${name}"`);
  if (!online.has(peer.id)) throw new Error(`${peer.name} is offline`);
  const { taskId } = await peerCall(peer.id, 'POST', '/mesh/v1/task', { text: String(request).slice(0, 8000), localOnly: !!ctx.localOnly });
  for (let i = 0; i < 400; i++) {
    await sleep(i < 4 ? 400 : 3000); if (ctx.signal?.aborted) throw new Error('stopped');
    const s = await peerCall(peer.id, 'GET', '/mesh/v1/task/status?id=' + taskId).catch(() => null);
    if (s?.state === 'done') return s.result || '(done; no text)';
    if (s?.state === 'refused') throw new Error(`${peer.name} did not take the task: ${s.result}`);
  }
  throw new Error('the other device did not finish in time');
}
/** A second device must say yes (used for permission changes once there is more than one device). */
export async function peerApproval(kind, summary, signal) {
  if (!transport) throw new Error('the connection between devices is off');
  await discover().catch(() => {});
  const peers = reachable(); if (!peers.length) throw Object.assign(new Error('no other joined device is online to approve'), { code: 'no-peer' });
  const asked = (await Promise.all(peers.map(async (p) => { const r = await peerCall(p.id, 'POST', '/mesh/v1/approve/request', { kind, summary }).catch(() => null); return r ? { p, id: r.approvalId } : null; }))).filter(Boolean);
  for (let i = 0; i < 150 && asked.length; i++) {
    await sleep(i < 5 ? 300 : 2000); if (signal?.aborted) break;
    for (const a of asked) { const s = await peerCall(a.p.id, 'GET', '/mesh/v1/approve/status?id=' + a.id).catch(() => null); if (s?.state === 'approved') return { ok: true, by: a.p.name }; if (s?.state === 'denied') return { ok: false, by: a.p.name }; }
  }
  return { ok: false };
}

// ---- a lost device --------------------------------------------------------------------------------------------------------------------
/** Cut a device off here, and tell the other joined devices to do the same (each checks the code itself). */
export async function revoke(deviceId, code) {
  const p = config.peers[deviceId]; if (!p) throw new Error('no such device');
  config.security.revoked.push({ deviceId, node: p.node || null, name: p.name, at: Date.now(), by: config.device.id });
  p.trusted = false; online.delete(deviceId); save(); emit('mesh');
  const told = [];
  if (transport) for (const peer of reachable()) { const ok = await peerCall(peer.id, 'POST', '/mesh/v1/revoke', { deviceId, node: p.node || null, name: p.name, code }).then(() => true, () => false); told.push({ name: peer.name, ok }); }
  return { told };
}
export function unrevoke(deviceId) { config.security.revoked = config.security.revoked.filter((r) => r.deviceId !== deviceId); save(); emit('mesh'); }

// ---- what this device answers when another one calls (server.mjs passes requests that came through the sidecar) -------------------
const bad = (status, error) => ({ status, json: { error } });
/** from: { node, name, addr } as the sidecar verified them. → { status, json } */
export async function handle(method, url, body, from, run) {
  const u = new URL(url, 'http://x'), p = u.pathname;
  if (isRevoked(null, from.node)) return bad(403, 'this device was cut off');
  if (method === 'GET' && p === '/mesh/v1/hello') return { status: 200, json: hello() };
  const entry = Object.entries(config.peers).find(([, x]) => x.node === from.node), peer = entry ? { id: entry[0], ...entry[1] } : null;

  if (method === 'POST' && p === '/mesh/v1/pair/request') {
    const d = body?.device; if (!d?.deviceId || d.proto !== PROTO) return bad(400, 'bad request');
    if (isRevoked(d.deviceId, from.node)) return bad(403, 'this device was cut off');
    const known = config.peers[d.deviceId];
    if (known?.trusted && known.node !== from.node) return bad(403, 'that device is already joined from another Tailscale node');
    config.peers[d.deviceId] = { ...known, name: String(d.name).slice(0, 60), role: d.role, kind: d.kind, os: d.os, node: from.node, addr: from.addr, trusted: !!known?.trusted, firstSeen: known?.firstSeen || Date.now(), lastSeen: Date.now() }; save();
    const pairId = uid(8), rec = { state: known?.trusted ? 'approved' : 'waiting', deviceId: d.deviceId, node: from.node }; pairs.set(pairId, rec);
    if (rec.state === 'waiting') policy.ask({ kind: 'pair', peerName: d.name, os: d.os, role: d.role, deviceKind: d.kind, tailscale: from.name }, { timeoutMs: 5 * 60000 }).then((r) => {
      rec.state = r.decision === 'allow' ? 'approved' : 'denied';
      if (rec.state === 'approved') { config.peers[d.deviceId].trusted = true; config.peers[d.deviceId].joinedAt = Date.now(); ensureTotp(); save(); emit('mesh'); emit('totp-enroll'); }
    });
    return { status: 200, json: { pairId } };
  }
  if (method === 'GET' && p === '/mesh/v1/pair/status') {
    const rec = pairs.get(u.searchParams.get('id')); if (!rec || rec.node !== from.node) return bad(404, 'unknown');
    return { status: 200, json: { state: rec.state, ...(rec.state === 'approved' ? { totp: totpSecret() } : {}) } };
  }

  if (!peer?.trusted || isRevoked(peer.id, from.node)) return bad(403, 'this device has not joined');
  config.peers[peer.id].lastSeen = Date.now();

  if (method === 'POST' && p === '/mesh/v1/memory/query') {
    if (!config.inbound.memory) return bad(403, 'this device does not answer memory questions');
    const ans = memory.answerFor(body?.role || peer.role, { q: String(body?.q || '').slice(0, 500), keys: (body?.keys || []).slice(0, 50) });
    const ticket = uid(10), held = ans.held.map((h) => { const i = memory.get(h.id); return { ...h, at: i.at, hash: hashOf(i.key, i.text) }; });
    if (held.length) { tickets.set(ticket, { node: from.node, ids: new Set(held.map((h) => h.id)), until: Date.now() + 10 * 60000 }); }
    return { status: 200, json: { items: ans.items, held, ticket } };
  }
  if (method === 'POST' && p === '/mesh/v1/memory/release') { // the user approved, on the asking device, items this device held back
    const t = tickets.get(body?.ticket); if (!t || t.node !== from.node || t.until < Date.now()) return bad(403, 'the request expired');
    tickets.delete(body.ticket);
    const items = (body.ids || []).filter((id) => t.ids.has(id)).map((id) => memory.get(id)).filter((i) => i && !i.deleted && i.scope === 'user').map(memory.pub);
    emit('notify', { title: 'WitMesh', body: `${peer.name}: ${items.length} memory item(s) were shared after the user's approval there` });
    return { status: 200, json: { items } };
  }
  if (method === 'POST' && p === '/mesh/v1/memory/decision') {
    const i = body?.item; if (!i?.key || !i.text || i.scope === 'device') return bad(400, 'bad item');
    memory.applyDecision(i); return { status: 200, json: { ok: true } };
  }
  if (method === 'POST' && p === '/mesh/v1/task') {
    if (config.inbound.tasks === 'deny') return bad(403, 'this device does not take work from other devices');
    const taskId = uid(8), rec = { state: 'working', result: '', node: from.node }; tasks.set(taskId, rec);
    (async () => {
      if (config.inbound.tasks !== 'allow') { const a = await policy.ask({ kind: 'peer-task', peerName: peer.name, text: String(body?.text || '').slice(0, 1000) }, { timeoutMs: 5 * 60000 }); if (a.decision !== 'allow') { rec.state = 'refused'; rec.result = a.decision === 'timeout' ? 'nobody approved it there' : 'the user declined it there'; return; } }
      try { rec.result = await run('peer_' + peer.id, String(body?.text || ''), { source: 'peer', peerName: peer.name, localOnly: !!body?.localOnly }); } catch (e) { rec.result = 'Error: ' + e.message; }
      rec.state = 'done';
    })();
    return { status: 200, json: { taskId } };
  }
  if (method === 'GET' && p === '/mesh/v1/task/status') { const rec = tasks.get(u.searchParams.get('id')); if (!rec || rec.node !== from.node) return bad(404, 'unknown'); return { status: 200, json: { state: rec.state, result: rec.result } }; }

  if (method === 'POST' && p === '/mesh/v1/approve/request') {
    const approvalId = uid(8), rec = { state: 'waiting', node: from.node }; approvals.set(approvalId, rec);
    policy.ask({ kind: 'peer-approval', peerName: peer.name, what: String(body?.kind || ''), summary: String(body?.summary || '').slice(0, 600) }, { timeoutMs: 5 * 60000 }).then((r) => { rec.state = r.decision === 'allow' ? 'approved' : 'denied'; });
    return { status: 200, json: { approvalId } };
  }
  if (method === 'GET' && p === '/mesh/v1/approve/status') { const rec = approvals.get(u.searchParams.get('id')); if (!rec || rec.node !== from.node) return bad(404, 'unknown'); return { status: 200, json: { state: rec.state } }; }

  if (method === 'POST' && p === '/mesh/v1/revoke') { // another joined device says a third one is lost; we check the authenticator code ourselves
    if (!totp.verify(totpSecret(), body?.code)) return bad(403, 'the code is not right');
    if (body.deviceId === config.device.id) return bad(400, 'a device is not cut off by a message to itself');
    if (!isRevoked(body.deviceId, body.node)) { config.security.revoked.push({ deviceId: body.deviceId, node: body.node || null, name: body.name, at: Date.now(), by: peer.id }); if (config.peers[body.deviceId]) config.peers[body.deviceId].trusted = false; online.delete(body.deviceId); save(); emit('mesh'); }
    return { status: 200, json: { ok: true } };
  }
  return bad(404, 'not found');
}
let poll = null;
export function watch() { poll = setInterval(() => discover().catch(() => {}), 30000); poll.unref?.(); }
