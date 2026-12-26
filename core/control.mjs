// "Only the user changes permissions" — the one place that checks it is the user, and that applies such a change.
// The app's own settings screen and a change that arrives from a linked WitBox server both end here, with the same check:
//   one device: the computer's password or fingerprint.
//   more than one: a code from the authenticator app AND a yes from another joined device.
// The agent has no tool that reaches this, does not know the password and cannot press "allow" on another device.
import { config, save, VERSION, trustedPeers } from './store.mjs';
import * as plat from './platform.mjs';
import * as policy from './policy.mjs';
import * as memory from './memory.mjs';
import * as mesh from './mesh.mjs';
import * as totp from './totp.mjs';
import * as providers from './providers.mjs';
import { TOOLS } from './tools/index.mjs';

const fail = (status, message, extra) => Object.assign(new Error(message), { status, ...extra });
const tries = { n: 0, until: 0 };
export async function authorizeChange(auth = {}, summary = '', { peerOk = true } = {}) {
  auth = auth || {};
  if (Date.now() < tries.until) throw fail(429, 'too many wrong attempts; wait a few minutes');
  const wrong = (m, code) => { if (++tries.n >= 5) { tries.n = 0; tries.until = Date.now() + 5 * 60000; } return fail(403, m, { code }); };
  const many = trustedPeers().length > 0;
  if (many && config.security.totpConfirmed) { if (!totp.verify(mesh.totpSecret(), auth.code)) throw wrong('the authenticator code is not right', 'code'); }
  else { const r = await plat.osAuth({ method: auth.method === 'biometric' ? 'biometric' : 'password', password: auth.password, reason: 'WitMesh: ' + summary }); if (!r.ok) throw wrong(r.why === 'not-available' ? 'this way of checking is not available on this computer' : auth.method === 'biometric' ? 'the fingerprint was not approved' : 'the computer did not accept the password', 'os'); }
  tries.n = 0;
  if (many && peerOk) { const r = await mesh.peerApproval('permissions', summary); if (!r.ok) throw fail(403, r.by ? `declined on ${r.by}` : 'no other device approved', { code: 'peer' }); return { by: r.by }; }
  return {};
}

const list = (v, n, f = (x) => String(x).trim()) => (Array.isArray(v) ? v : []).map(f).filter(Boolean).slice(0, n);
/** A permissions object as it may be stored, checked against what this user really has on this computer. */
export function cleanPermissions(p, priv = plat.privileges(true)) {
  if (!p || !policy.MODES.includes(p.mode)) throw fail(400, 'unknown mode');
  const cur = config.permissions, c = p.custom || cur.custom || {};
  const osLevel = c.osLevel || 'user';
  if (!['user', 'admin', 'root'].includes(osLevel)) throw fail(400, 'unknown level');
  if (p.mode === 'custom' && !plat.levelAllowed(osLevel, priv)) throw fail(403, 'this user does not have that level on this device', { code: 'level' });
  const ask = Object.fromEntries(policy.ASKS.map((k) => [k, c.ask?.[k] !== false]));
  return { mode: p.mode, fullLevel: plat.levelAllowed('admin', priv) ? 'admin' : 'user',
    custom: { osLevel: plat.levelAllowed(osLevel, priv) ? osLevel : 'user', ask, tools: list(c.tools, 100).filter((t) => TOOLS.some((x) => x.name === t)), apps: list(c.apps, 200, (a) => String(a).trim().toLowerCase()), folders: list(c.folders, 100) } };
}
/** The protected part of a change, checked: { permissions?, inbound?, role?, kind? } (only what was asked). */
export function cleanProtected(b = {}) {
  const out = {};
  if (b.permissions) out.permissions = cleanPermissions(b.permissions);
  if (b.inbound) out.inbound = { memory: !!b.inbound.memory, tasks: ['ask', 'allow', 'deny'].includes(b.inbound.tasks) ? b.inbound.tasks : 'ask' };
  if (b.role != null) { if (!memory.ROLES[b.role]) throw fail(400, 'unknown role'); out.role = b.role; }
  if (b.kind != null) { if (!['desktop', 'server'].includes(b.kind)) throw fail(400, 'unknown kind'); out.kind = b.kind; }
  return out;
}
export const isEmpty = (n) => !Object.keys(n).length;
/** What is about to change, in words (shown where the user confirms, and to the second device that approves). */
export function describe(n) {
  const p = n.permissions, c = p?.custom;
  return [p && `permissions: ${p.mode}` + (p.mode === 'custom' ? ` (level ${c.osLevel}; asks before: ${policy.ASKS.filter((k) => c.ask[k]).join(', ') || 'nothing'}${c.tools.length ? `; ${c.tools.length} tools` : ''}${c.apps.length ? `; programs: ${c.apps.join(', ')}` : ''}${c.folders.length ? `; folders: ${c.folders.join(', ')}` : ''})` : ''),
    n.inbound && `other devices may ask: memory ${n.inbound.memory ? 'yes' : 'no'}, work ${n.inbound.tasks}`, n.role && `role: ${n.role}`, n.kind && `kind: ${n.kind}`].filter(Boolean).join('; ');
}
export function applyProtected(n, by = 'this device') {
  if (n.permissions) config.permissions = { ...n.permissions, changedAt: Date.now(), changedBy: by };
  if (n.inbound) config.inbound = n.inbound;
  if (n.role) config.device.role = n.role;
  if (n.kind) config.device.kind = n.kind;
  save();
}

/** The settings as a linked WitBox server may see them (no secrets): docs/WITBOX_LINK.md, section 4. */
export function snapshot() {
  const priv = plat.privileges(), d = config.device, p = config.permissions;
  return { device: { id: d.id, name: d.name, role: d.role, kind: d.kind, os: d.os }, version: VERSION, lang: config.lang,
    permissions: { mode: p.mode, custom: p.custom }, inbound: config.inbound,
    models: { mode: config.models.mode, current: providers.current(), accounts: config.accounts.map((a) => ({ id: a.id, kind: a.provider, name: providers.nameOf(a), models: (a.on?.length ? a.on : a.models).slice(0, 60) })) },
    levels: { user: true, admin: plat.levelAllowed('admin', priv), root: plat.levelAllowed('root', priv) },
    tools: TOOLS.map((t) => ({ name: t.name, description: t.description.split('.')[0] })),
    authMethods: Object.entries(plat.authMethods()).filter(([, v]) => v).map(([k]) => k), manyDevices: trustedPeers().length > 0,
    totp: !!config.security.totpSealed && config.security.totpConfirmed, managed: !!plat.enterprise().managed };
}
