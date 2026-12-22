// Scheduled tasks: the agent does something later, or again and again, without the user present. What needs the user's
// approval still waits for it (the card shows in the app; unanswered, the action is not done).
import { fileOf, readJson, writeAtomic, uid, emit } from './store.mjs';
import * as agent from './agent.mjs';

const FILE = () => fileOf('routines.json');
let items = null;
const data = () => (items ||= readJson(FILE(), []));
const persist = () => { writeAtomic(FILE(), JSON.stringify(items, null, 1)); emit('routines'); };
export const reload = () => { items = null; };

export function normSchedule(s) {
  if (!s || typeof s !== 'object') throw new Error('a schedule is needed');
  if (s.type === 'once') { const at = new Date(s.at).getTime(); if (!Number.isFinite(at)) throw new Error('once: "at" is not a date'); return { type: 'once', at }; }
  if (s.type === 'interval') { const m = Math.round(Number(s.minutes)); if (!(m >= 1)) throw new Error('interval: minutes must be 1 or more'); return { type: 'interval', minutes: m }; }
  if (s.type === 'daily') { const m = /^(\d{1,2}):(\d{2})$/.exec(String(s.time || '')); if (!m || +m[1] > 23 || +m[2] > 59) throw new Error('daily: time must be HH:MM');
    const days = Array.isArray(s.days) ? [...new Set(s.days.map(Number).filter((d) => d >= 0 && d <= 6))] : []; return { type: 'daily', time: `${m[1].padStart(2, '0')}:${m[2]}`, ...(days.length ? { days } : {}) }; }
  throw new Error('schedule type must be once, daily or interval');
}
/** When a schedule fires next after `from` (local time), or null. */
export function nextRun(s, from = Date.now()) {
  if (s.type === 'once') return s.at > from ? s.at : null;
  if (s.type === 'interval') return from + s.minutes * 60000;
  const [h, m] = s.time.split(':').map(Number);
  for (let i = 0; i < 8; i++) { const d = new Date(from); d.setDate(d.getDate() + i); d.setHours(h, m, 0, 0); if (d.getTime() > from && (!s.days || s.days.includes(d.getDay()))) return d.getTime(); }
  return null;
}
export const list = () => data().map((r) => ({ ...r }));
export function create({ name, prompt, schedule, localOnly = false }) {
  const s = normSchedule(schedule), r = { id: 'r_' + uid(4), name: String(name || 'task').slice(0, 80), prompt: String(prompt || '').slice(0, 8000), schedule: s, localOnly: !!localOnly, enabled: true, createdAt: Date.now(), next: nextRun(s), last: null };
  if (!r.prompt) throw new Error('what should the task do?');
  data().push(r); persist(); return r;
}
export function patch(id, b) {
  const r = data().find((x) => x.id === id); if (!r) return null;
  if (b.name != null) r.name = String(b.name).slice(0, 80); if (b.prompt != null) r.prompt = String(b.prompt).slice(0, 8000);
  if (b.localOnly != null) r.localOnly = !!b.localOnly; if (b.enabled != null) r.enabled = !!b.enabled;
  if (b.schedule) r.schedule = normSchedule(b.schedule);
  r.next = r.enabled ? nextRun(r.schedule) : null; persist(); return r;
}
export function remove(id) { const n = data().length; items = data().filter((r) => r.id !== id); if (items.length === n) return false; persist(); return true; }

const busy = new Set();
export async function runNow(id) {
  const r = data().find((x) => x.id === id); if (!r || busy.has(id)) return null;
  busy.add(id); const conv = 'routine_' + r.id;
  try {
    const out = await agent.send(conv, r.prompt, { source: 'routine', localOnly: r.localOnly });
    r.last = { at: Date.now(), result: String(out || '').slice(0, 500) }; emit('notify', { title: r.name, body: r.last.result });
  } catch (e) { r.last = { at: Date.now(), error: e.message }; }
  finally { busy.delete(id); persist(); }
  return r.last;
}
export function tick(now = Date.now()) {
  for (const r of data()) {
    if (!r.enabled || !r.next || r.next > now) continue;
    r.next = r.schedule.type === 'once' ? null : nextRun(r.schedule, now); if (r.schedule.type === 'once') r.enabled = false;
    persist(); runNow(r.id).catch(() => {});
  }
}
let timer = null;
export function start() { timer = setInterval(() => { try { tick(); } catch (e) { console.error('scheduler:', e.message); } }, 20000); timer.unref?.(); }
export const stopScheduler = () => clearInterval(timer);
