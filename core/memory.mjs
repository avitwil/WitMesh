// Local memory. Every item says what it is about (key, topics), whose it is (scope), when it was written and on which
// device. There is no full synchronisation between devices:
//   · scope "user"   — knowledge about the user. Other devices of the same owner may ASK for it (mesh.mjs), and get
//                      only what fits their role and is not sensitive; the rest moves only when the user approves.
//   · scope "device" — knowledge about this computer (paths, programs, its quirks). It never leaves the device.
// When two devices hold different answers for the same key, nothing is overwritten: the user chooses, and both update.
import { config, fileOf, readJson, writeAtomic, uid, emit } from './store.mjs';

// ---- roles: what an agent is for, and so which topics it may be handed without asking -----------------------------------
export const TOPICS = ['identity', 'preferences', 'personal', 'family', 'health', 'finance', 'calendar', 'contacts', 'work', 'projects', 'code', 'clients', 'home', 'media', 'shopping', 'ops'];
const COMMON = ['identity', 'preferences'];
export const ROLES = {
  personal: { he: 'עוזר אישי', en: 'Personal assistant', topics: [...COMMON, 'personal', 'family', 'calendar', 'contacts', 'home', 'shopping', 'media'] },
  work: { he: 'עבודה', en: 'Work', topics: [...COMMON, 'work', 'projects', 'clients', 'calendar', 'contacts', 'code'] },
  developer: { he: 'פיתוח', en: 'Development', topics: [...COMMON, 'code', 'projects', 'work', 'ops'] },
  home: { he: 'בית ומדיה', en: 'Home and media', topics: [...COMMON, 'home', 'media', 'family', 'shopping'] },
  server: { he: 'שרת', en: 'Server', topics: [...COMMON, 'ops', 'code', 'projects'] },
};
export const roleTopics = (role) => (ROLES[role] || ROLES.personal).topics;
// Topics that are sensitive whatever the role, and text that looks like a secret or an identifier.
const SENSITIVE_TOPICS = new Set(['health', 'finance']);
const SENSITIVE_RX = /\b\d{9}\b|\b(?:\d[ -]?){13,19}\b|\b[A-Z]{2}\d{2}[A-Z0-9]{10,30}\b|password|passcode|סיסמ|קוד סודי|תעודת זהות|ת\.?ז\.?|דרכון|passport|כרטיס אשראי|credit card|cvv|חשבון בנק|iban|diagnos|אבחנה|תרופ|medication|salary|משכורת|api[_ -]?key|secret|token/i;
export const looksSensitive = (text, topics = []) => topics.some((t) => SENSITIVE_TOPICS.has(t)) || SENSITIVE_RX.test(String(text));

// ---- the store ----------------------------------------------------------------------------------------------------------
const FILE = () => fileOf('memory.json');
let db = null;
const data = () => (db ||= readJson(FILE(), { items: [], conflicts: [] }));
const persist = () => { writeAtomic(FILE(), JSON.stringify(db, null, 1)); emit('memory'); };
export const reload = () => { db = null; };
export const normKey = (k) => String(k || '').trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '.').replace(/^\.+|\.+$/g, '').slice(0, 80);
const cleanTopics = (t) => [...new Set((Array.isArray(t) ? t : [t]).map((x) => String(x || '').toLowerCase()).filter((x) => TOPICS.includes(x)))];

export const all = () => data().items.filter((i) => !i.deleted);
export const get = (id) => data().items.find((i) => i.id === id);
export const byKey = (key, scope = 'user') => all().find((i) => i.key === normKey(key) && i.scope === scope);

/** Save or replace (same key and scope). `from` keeps the time and device of an item that came from another device. */
export function save({ key, text, scope = 'user', topics = [], sensitive, from } = {}) {
  text = String(text || '').trim().slice(0, 4000); if (!text) throw new Error('nothing to remember');
  scope = scope === 'device' ? 'device' : 'user';
  const k = normKey(key) || 'note.' + uid(4), tp = cleanTopics(topics);
  if (!tp.length) tp.push(scope === 'device' ? 'ops' : 'personal');
  const item = { id: 'm_' + uid(6), key: k, text, scope, topics: tp, sensitive: sensitive ?? looksSensitive(text, tp),
    at: from?.at || Date.now(), device: from?.device || config.device.id, deviceName: from?.deviceName || config.device.name };
  const d = data(), old = d.items.findIndex((i) => i.key === k && i.scope === scope && !i.deleted);
  if (old >= 0) { item.id = d.items[old].id; item.previous = { text: d.items[old].text, at: d.items[old].at, device: d.items[old].device }; d.items[old] = item; } else d.items.push(item);
  persist(); return item;
}
export function forget(idOrKey) {
  const d = data(), i = d.items.find((x) => !x.deleted && (x.id === idOrKey || x.key === normKey(idOrKey)));
  if (!i) return false;
  Object.assign(i, { deleted: true, text: '', at: Date.now(), device: config.device.id, deviceName: config.device.name }); persist(); return true;
}

// ---- search: ranked words, with the Hebrew one-letter prefixes taken off (adapted from WitBox server/memory.mjs) --------
const STOP = new Set(['the', 'a', 'an', 'of', 'to', 'in', 'is', 'and', 'or', 'my', 'me', 'i', 'what', 'של', 'את', 'על', 'עם', 'זה', 'מה', 'אני', 'לי', 'הוא', 'היא', 'כן', 'לא']);
export function words(text) {
  const out = new Set();
  for (const w of String(text || '').toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) || []) {
    if (STOP.has(w)) continue; out.add(w);
    if (/^[\u0590-\u05ff]/.test(w)) { let s = w; while (s.length > 3 && 'והבלכמש'.includes(s[0])) { s = s.slice(1); out.add(s); } }
  }
  return out;
}
// An item's words are worked out once and kept for as long as the item says the same thing.
const wordsKept = new WeakMap();
function wordsOf(i) {
  const src = i.key.replace(/\./g, ' ') + ' ' + i.text + ' ' + i.topics.join(' '), c = wordsKept.get(i);
  if (c && c.src === src) return c.ws;
  const ws = words(src); wordsKept.set(i, { src, ws }); return ws;
}
export function search(q, { scope, limit = 8, items = all() } = {}) {
  const qs = words(q); if (!qs.size) return [];
  return items.filter((i) => !scope || i.scope === scope).map((i) => {
    const ws = wordsOf(i); let s = 0;
    for (const w of qs) if (ws.has(w)) s += 1; else for (const x of ws) if (x.length > 3 && w.length > 3 && (x.startsWith(w) || w.startsWith(x))) { s += 0.5; break; }
    return { i, s: s / Math.sqrt(qs.size) };
  }).filter((x) => x.s > 0).sort((a, b) => b.s - a.s || b.i.at - a.i.at).slice(0, limit).map((x) => x.i);
}

// ---- answering another device ---------------------------------------------------------------------------------------------
/**
 * What this device answers when a device with `role` asks about `q` (or for exact keys).
 * → { items: [...whole items it may have], held: [{ id, key, topics, why }] } — held items carry no text.
 */
export function answerFor(role, { q = '', keys = [] } = {}) {
  const want = new Set(keys.map(normKey)), allowed = new Set(roleTopics(role));
  const pool = all().filter((i) => i.scope === 'user');
  const found = [...new Map([...pool.filter((i) => want.has(i.key)), ...(q ? search(q, { items: pool, limit: 12 }) : [])].map((i) => [i.id, i])).values()];
  const items = [], held = [];
  for (const i of found) {
    const why = i.sensitive ? 'sensitive' : !i.topics.some((t) => allowed.has(t)) ? 'outside-role' : '';
    if (why) held.push({ id: i.id, key: i.key, topics: i.topics, why }); else items.push(pub(i));
  }
  return { items, held };
}
export const pub = (i) => ({ id: i.id, key: i.key, text: i.text, scope: i.scope, topics: i.topics, sensitive: !!i.sensitive, at: i.at, device: i.device, deviceName: i.deviceName });

// ---- taking in what another device answered: adopt what is new, raise a conflict where the two differ ----------------------
const same = (a, b) => a.trim().replace(/\s+/g, ' ').toLowerCase() === b.trim().replace(/\s+/g, ' ').toLowerCase();
export function takeIn(remoteItems, peer) {
  const adopted = [], conflicts = [];
  for (const r of remoteItems || []) {
    if (!r?.key || !r.text || r.scope === 'device') continue;
    const mine = byKey(r.key, 'user');
    if (!mine) { adopted.push(save({ key: r.key, text: r.text, topics: r.topics, sensitive: r.sensitive, from: { at: r.at, device: r.device, deviceName: r.deviceName } })); continue; }
    if (same(mine.text, r.text)) continue;
    conflicts.push(raise(mine, r, peer));
  }
  return { adopted, conflicts };
}
export function raise(mine, theirs, peer) {
  const d = data(), open = d.conflicts.find((c) => !c.resolved && c.key === mine.key && c.peer === peer.id);
  const c = { id: open?.id || 'c_' + uid(6), key: mine.key, peer: peer.id, peerName: peer.name, at: Date.now(),
    mine: { text: mine.text, at: mine.at, device: mine.device, deviceName: mine.deviceName },
    theirs: { text: theirs.text, at: theirs.at, device: theirs.device, deviceName: theirs.deviceName }, topics: mine.topics, sensitive: !!(mine.sensitive || theirs.sensitive) };
  if (open) Object.assign(open, c); else d.conflicts.push(c);
  persist(); emit('conflicts'); return c;
}
export const conflicts = () => data().conflicts.filter((c) => !c.resolved);
export const getConflict = (id) => data().conflicts.find((c) => c.id === id);
/** The user chose. Returns the item both devices must now hold (the caller sends it to the other device). */
export function resolve(id, choice, text) {
  const c = getConflict(id); if (!c || c.resolved) throw new Error('no such open conflict');
  const chosen = choice === 'mine' ? c.mine.text : choice === 'theirs' ? c.theirs.text : String(text || '').trim();
  if (!chosen) throw new Error('nothing chosen');
  const item = save({ key: c.key, text: chosen, topics: c.topics, sensitive: c.sensitive }); // time and device of the decision
  Object.assign(c, { resolved: true, resolvedAt: item.at, choice }); persist(); emit('conflicts');
  return item;
}
/** The other device tells us what the user decided there. */
export function applyDecision(item) {
  const saved = save({ key: item.key, text: item.text, topics: item.topics, sensitive: item.sensitive, from: { at: item.at, device: item.device, deviceName: item.deviceName } });
  for (const c of data().conflicts) if (!c.resolved && c.key === saved.key) Object.assign(c, { resolved: true, resolvedAt: item.at, choice: 'remote' });
  persist(); emit('conflicts'); return saved;
}

/** The lines that go into the system prompt for one message. */
export function brief(text) {
  const hits = search(text, { limit: 6 }); if (!hits.length) return '';
  return hits.map((i) => `- [${i.key}] ${i.text} (${i.scope === 'device' ? 'this device' : 'about the user'}, ${new Date(i.at).toISOString().slice(0, 10)}, from ${i.deviceName})`).join('\n');
}
