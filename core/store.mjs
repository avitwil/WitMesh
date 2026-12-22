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
export const VERSION = '0.1.0';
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
  device: { id: 'd_' + uid(8), name: os.hostname(), role: 'personal', kind: 'desktop', os: WIN ? 'windows' : 'linux', createdAt: Date.now() },
  // osLevel: user | admin | root ("dangerous mode"). mode: full | partial | scoped (policy.mjs).
  permissions: { osLevel: 'user', mode: 'partial', scoped: { tools: [], apps: [], folders: [] }, changedAt: 0 },
  // what other devices of the same owner may ask of this one
  inbound: { memory: true, tasks: 'ask' /* ask | allow | deny */ },
  provider: null, // { id, model, baseUrl, apiMode, keySealed, local }
  security: { totpSealed: null, totpConfirmed: false, revoked: [] },
  peers: {},      // deviceId -> { name, role, kind, os, node, addr, trusted, firstSeen, lastSeen }
  mesh: { enabled: false },
  voice: { lang: 'he-IL', speak: true },
  ui: { port: 7717 },
});
export let config = DEFAULTS();
const merge = (base, over) => { for (const [k, v] of Object.entries(over || {})) base[k] = v && typeof v === 'object' && !Array.isArray(v) && base[k] && typeof base[k] === 'object' && !Array.isArray(base[k]) ? merge(base[k], v) : v; return base; };
export function load() {
  ensureData();
  config = merge(DEFAULTS(), readJson(fileOf('config.json'), {}));
  if (!fs.existsSync(fileOf('config.json'))) save();
  return config;
}
export function save() { writeAtomic(fileOf('config.json'), JSON.stringify(config, null, 1)); emit('config'); }

/** What the user interface may see of the configuration: no sealed values. */
export function publicConfig() {
  const { security, provider, ...rest } = config;
  return { ...rest,
    provider: provider ? { id: provider.id, model: provider.model, baseUrl: provider.baseUrl, local: !!provider.local, hasKey: !!provider.keySealed } : null,
    security: { totp: !!security.totpSealed && security.totpConfirmed, revoked: security.revoked } };
}
export const trustedPeers = () => Object.entries(config.peers).filter(([id, p]) => p.trusted && !isRevoked(id, p.node)).map(([id, p]) => ({ id, ...p }));
export const isRevoked = (deviceId, node) => config.security.revoked.some((r) => (deviceId && r.deviceId === deviceId) || (node && r.node === node));
