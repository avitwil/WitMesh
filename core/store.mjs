// Where WitMesh keeps what it knows on this computer, and the one event bus the rest of the code talks through.
// Everything is a file under DATA (mode 700): config.json (the device, its permissions, its provider, its peers),
// memory.json, routines.json, conversations/*.jsonl, vault.key. Nothing here is ever sent to another device as a file.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { fileURLToPath } from 'node:url';

export const WIN = process.platform === 'win32';
export const VERSION = '0.2.1';
export const DATA = path.resolve(process.env.WITMESH_HOME || (WIN
  ? path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'WitMesh')
  : path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), 'witmesh')));
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const uid = (n = 8) => crypto.randomBytes(n).toString('hex');
export const bus = new EventEmitter(); bus.setMaxListeners(100);
export const emit = (type, data = {}) => bus.emit('event', { type, at: Date.now(), ...data });

export function ensureData() {
  fs.mkdirSync(path.join(DATA, 'conversations'), { recursive: true, mode: 0o700 });
  if (!WIN) try { fs.chmodSync(DATA, 0o700); } catch {}
}
/** Replace a file completely or not at all (a temporary file in the same folder, then rename). */
export function writeAtomic(file, text, mode = 0o600) {
  const tmp = file + '.' + uid(4) + '.tmp';
  fs.writeFileSync(tmp, text, { mode });
  try { fs.renameSync(tmp, file); } catch (e) { try { fs.unlinkSync(tmp); } catch {} throw e; }
}
export function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) {
    if (e.code !== 'ENOENT' && fs.existsSync(file)) { // damaged: keep it aside, never overwrite it silently
      try { fs.copyFileSync(file, file + '.damaged-' + Date.now()); } catch {}
    }
    return fallback;
  }
}
export const fileOf = (name) => path.join(DATA, name);

// ---- the device's configuration ------------------------------------------------------------------------------------
// role: what this agent is for (memory.mjs ROLES). kind: desktop (talks and asks others) · server (only receives work).
const DEFAULTS = () => ({
  version: 1,
  setupDone: false,
  lang: 'he',
  device: { id: 'd_' + uid(8), name: process.env.WITMESH_DEVICE_NAME || os.hostname(), role: 'personal', kind: 'desktop', os: process.platform === 'android' || process.env.WITMESH_ANDROID_BRIDGE ? 'android' : WIN ? 'windows' : 'linux', createdAt: Date.now() },
  // mode: basic | full | custom (policy.mjs). Only in "custom" is each permission chosen on its own.
  permissions: { mode: 'basic', fullLevel: 'user', custom: { osLevel: 'user', ask: { delete: true, send: true, pay: true, install: true, system: true, screen: true }, tools: [], apps: [], folders: [] }, changedAt: 0 },
  // what other devices of the same owner may ask of this one
  inbound: { memory: true, tasks: 'ask' /* ask | allow | deny */ },
  // the model accounts connected ON THIS DEVICE (providers.mjs): [{ id, provider, name, baseUrl, apiMode, local, keySealed, models, on }]
  accounts: [],
  // mode auto: each request goes to the model that suits it best, out of the switched-on models of every account.
  // mode manual: always `current` ("<account id>:<model>").
  models: { mode: 'auto', current: '' },
  // the link to a WitBox server (witbox.mjs). Made only after the user said yes.
  witbox: { linked: false, serverId: '', name: '', socket: '', url: '', keySealed: null, linkId: '', linkedAt: 0, declined: [] },
  security: { totpSealed: null, totpConfirmed: false, revoked: [] },
  peers: {},      // deviceId -> { name, role, kind, os, node, addr, trusted, firstSeen, lastSeen }
  mesh: { enabled: false },
  voice: { speak: true, name: '', rate: 1 },
  ui: { port: 7717 },
});
export let config = DEFAULTS();
const merge = (base, over) => { for (const [k, v] of Object.entries(over || {})) base[k] = v && typeof v === 'object' && !Array.isArray(v) && base[k] && typeof base[k] === 'object' && !Array.isArray(base[k]) ? merge(base[k], v) : v; return base; };
export function load() {
  ensureData();
  const raw = readJson(fileOf('config.json'), {});
  config = merge(DEFAULTS(), raw);
  if (migrate(raw)) save();
  if (!fs.existsSync(fileOf('config.json'))) save();
  return config;
}
// A configuration written by an earlier version: three approval modes plus a separate level, and one provider.
export function migrate(raw) {
  let changed = false; const p = raw.permissions;
  if (p && ['partial', 'scoped'].includes(p.mode) || (p && p.mode === 'full' && p.osLevel)) {
    const lvl = p.osLevel || 'user', sc = p.scoped || {}, all = { delete: true, send: true, pay: true, install: true, system: true };
    const custom = { osLevel: lvl, ask: all, tools: p.mode === 'scoped' ? sc.tools || [] : [], apps: p.mode === 'scoped' ? sc.apps || [] : [], folders: p.mode === 'scoped' ? sc.folders || [] : [] };
    const mode = p.mode === 'partial' && lvl === 'user' ? 'basic' : p.mode === 'full' && lvl !== 'root' ? 'full' : 'custom';
    config.permissions = { mode, fullLevel: lvl === 'root' ? 'admin' : lvl, custom, changedAt: p.changedAt || 0 }; changed = true;
  }
  if (raw.provider && raw.provider.id) {
    const o = raw.provider, id = 'a_' + uid(4);
    config.accounts = [...(raw.accounts || []), { id, provider: o.id, name: '', baseUrl: o.baseUrl || '', apiMode: o.apiMode || '', local: !!o.local, keySealed: o.keySealed || null, models: o.models || [o.model].filter(Boolean), on: [o.model].filter(Boolean), connectedAt: o.connectedAt || Date.now() }];
    config.models = { mode: 'manual', current: id + ':' + (o.model || '') }; changed = true;
  }
  if ('provider' in config) { delete config.provider; changed = changed || 'provider' in raw; }
  return changed;
}
export function save() { writeAtomic(fileOf('config.json'), JSON.stringify(config, null, 1)); emit('config'); }

/** What the user interface may see of the configuration: no sealed values. */
export function publicConfig() {
  const { security, accounts, witbox, ...rest } = config;
  return { ...rest,
    accounts: accounts.map((a) => ({ id: a.id, kind: a.provider, name: a.name || '', baseUrl: a.baseUrl, local: !!a.local, hasKey: !!a.keySealed, models: a.models || [], on: a.on || [], apiMode: a.apiMode || '', ...(a.cli ? { cli: a.cli, info: a.info || {}, plan: a.plan || null } : {}), ...(a.oauthSealed ? { signin: true, email: a.email || '', needsSignIn: !!a.needsSignIn } : {}), tier: a.tier || {} })),
    witbox: { linked: !!witbox.linked, serverId: witbox.serverId, name: witbox.name, url: witbox.url, linkedAt: witbox.linkedAt, viaSocket: !!witbox.socket },
    security: { totp: !!security.totpSealed && security.totpConfirmed, revoked: security.revoked } };
}
export const trustedPeers = () => Object.entries(config.peers).filter(([id, p]) => p.trusted && !isRevoked(id, p.node)).map(([id, p]) => ({ id, ...p }));
export const isRevoked = (deviceId, node) => config.security.revoked.some((r) => (deviceId && r.deviceId === deviceId) || (node && r.node === node));
