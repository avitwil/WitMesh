// The model accounts the user connected ON THIS DEVICE, and which model a request runs on.
// A key is sealed here (vault.mjs) with a key that exists only on this device; no mesh endpoint reads this file, and
// another device that wants work done here uses this device's connection without ever seeing it.
// Several accounts can be connected at once. In "auto" each request goes to the model that suits it best out of the
// switched-on models of every account (modelskills.mjs, WitBox's mechanism); in "manual" always to the chosen one.
import { config, save, uid } from './store.mjs';
import { seal, open } from './vault.mjs';
import { CATALOG, provider as catalogOf, knownCtx, sees, effortOf, isLocalUrl, readListed } from './engine/registry.mjs';
import { stream } from './engine/wire.mjs';
import { ProviderError, noteSecret } from './engine/errors.mjs';
import * as claudecode from './claudecode.mjs';
import * as skills from './modelskills.mjs';

const CC = claudecode.ID;
export const catalog = () => CATALOG.filter((p) => !p.kinds.includes('subscription')).map((p) => ({ id: p.id, name: p.name, kinds: p.kinds, baseUrl: p.baseUrl, keyUrl: p.keyUrl, models: p.models, note: p.note, local: p.kinds.includes('local') }))
  // the user's Claude account, through the official Claude Code on this computer (no key; see claudecode.mjs)
  .concat([{ id: CC, name: 'Claude account (through Claude Code)', kinds: ['claude-code'], baseUrl: '', keyUrl: '', models: claudecode.MODELS, note: '', local: false, viaClaudeCode: true }]);

const fail = (m, status = 400) => Object.assign(new Error(m), { status });
const acc = (id) => config.accounts.find((a) => a.id === id) || null;
export const ref = (accountId, model) => accountId + ':' + model;
export function parse(r) { const s = String(r || ''), i = s.indexOf(':'); if (i < 1) return null; const a = acc(s.slice(0, i)); return a ? { account: a, model: s.slice(i + 1) } : null; }
export const nameOf = (a) => a.name || (a.provider === CC ? 'Claude' : catalogOf(a.provider)?.name || a.provider);
/** Every switched-on model of every account: what automatic choice picks from. */
export const pool = () => config.accounts.flatMap((a) => (a.on || []).filter((m) => (a.models || []).includes(m)).map((m) => ref(a.id, m)));
/** The model "manual" runs on: the chosen one while it still exists, else the first there is. */
export function current() {
  const p = parse(config.models.current);
  if (p && p.model) return ref(p.account.id, p.model);
  return pool()[0] || (config.accounts[0] ? ref(config.accounts[0].id, config.accounts[0].models?.[0] || '') : '');
}
/** What the interface shows of the model in use, with no secret in it. */
export function currentPublic() { const p = parse(current()); return p ? { id: p.account.provider, account: p.account.id, model: p.model, local: !!p.account.local, hasKey: !!p.account.keySealed, name: nameOf(p.account) } : null; }

/** What the engine needs for one call, or null when nothing is connected. The key is opened only here. */
export function target(r) {
  const p = parse(r) || parse(current()); if (!p) return null;
  const c = p.account, m = p.model;
  if (c.provider === CC) return { ref: ref(c.id, m), provider: CC, label: 'Claude Code', model: m || 'default', apiKey: '', local: false, caps: { images: false, ctxWindow: 200000 } };
  const cat = catalogOf(c.provider) || catalogOf('custom');
  const apiKey = c.keySealed ? open(c.keySealed) : ''; noteSecret(apiKey);
  return { ref: ref(c.id, m), provider: c.provider, label: nameOf(c), apiMode: c.apiMode || cat.apiMode, baseUrl: c.baseUrl || cat.baseUrl, apiKey, model: m, quirks: cat.quirks || {}, local: !!c.local,
    headers: (c.apiMode || cat.apiMode) === 'anthropic' ? {} : undefined,
    caps: { images: sees(c.provider, m), ctxWindow: knownCtx(m) || 128000 }, effort: effortOf(c.provider, c.apiMode || cat.apiMode, m) };
}

async function listModels(t) {
  const base = t.baseUrl.replace(/\/+$/, ''), url = t.apiMode === 'anthropic' ? base + (base.endsWith('/v1') ? '' : '/v1') + '/models' : base + '/models';
  const headers = t.apiMode === 'anthropic' ? { 'x-api-key': t.apiKey, 'anthropic-version': '2023-06-01' } : t.apiKey ? { authorization: 'Bearer ' + t.apiKey } : {};
  const r = await fetch(url, { headers, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new ProviderError(`HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`, { status: r.status, provider: t.label });
  const j = await r.json();
  return (j.data || j.models || []).map(readListed).filter((m) => m && m.chat).map((m) => m.id);
}
const okModel = (m) => /^[\w.\-\[\]:/@+]{1,120}$/.test(String(m || ''));
const publicOf = (a) => ({ account: a.id, id: a.provider, name: nameOf(a), local: !!a.local, models: a.models, on: a.on });
async function claudeCodeReady() {
  // nothing to store but the choice: the sign-in is Claude Code's own, and WitMesh only asks it "signed in?"
  const s = await claudecode.status();
  if (!s.installed) throw fail('Claude Code is not installed on this computer');
  if (!s.signedIn) throw fail('Claude Code is not signed in: open Claude Code and sign in there, then try again');
}

/**
 * Connect an account (or connect again one that exists: the same provider at the same address). It is checked with
 * one tiny request before anything is saved. → { account, id, model, local, models, on }
 */
export async function connect({ id, apiKey = '', baseUrl = '', model = '', apiMode = '', name = '' }) {
  if (id === CC) {
    await claudeCodeReady();
    let a = config.accounts.find((x) => x.provider === CC);
    const m = okModel(model) ? model : a ? parse(config.models.current)?.account === a && parse(config.models.current).model || 'default' : 'default';
    if (!a) { a = { id: 'a_' + uid(4), provider: CC, name: '', baseUrl: '', apiMode: '', local: false, keySealed: null, models: [...claudecode.MODELS], on: claudecode.MODELS.filter((x) => x !== 'default'), connectedAt: Date.now() }; config.accounts.push(a); }
    if (!a.models.includes(m)) a.models.push(m);
    if (!config.models.current || model) config.models.current = ref(a.id, m);
    save(); return { ...publicOf(a), model: m };
  }
  const cat = catalogOf(id); if (!cat || cat.kinds.includes('subscription')) throw fail('unknown provider');
  const url = (baseUrl || cat.baseUrl || '').trim(); if (!url) throw fail('an address is needed for this provider');
  const local = cat.kinds.includes('local') || isLocalUrl(url);
  const old = config.accounts.find((x) => x.provider === id && (x.baseUrl || '') === url);
  if (!local && !apiKey && !old?.keySealed) throw fail('an API key is needed');
  const key = apiKey || (old?.keySealed ? open(old.keySealed) : '');
  const t = { provider: id, label: cat.name, apiMode: apiMode || cat.apiMode, baseUrl: url, apiKey: key, model, quirks: cat.quirks || {}, local, firstByteMs: local ? 120000 : 30000 };
  noteSecret(key);
  let listed = []; try { listed = await listModels(t); } catch (e) { if (e.status === 401 || e.status === 403) throw e; }
  t.model = model || cat.models.find((m) => !listed.length || listed.includes(m)) || listed[0] || '';
  if (!t.model) throw fail('no model was found on this connection; type a model name');
  let ok = false;
  for await (const e of stream({ target: t, caps: { images: false }, system: 'Reply with the single word: ok', tools: [], messages: [{ role: 'user', content: [{ type: 'text', text: 'ok?' }] }], effortFields: {} })) if (e.type === 'done') ok = true;
  if (!ok) throw fail('the provider did not answer', 502);
  const models = [...new Set([...listed, ...(listed.length ? [] : cat.models), t.model])].slice(0, 400);
  // what automatic choice may use at first: the models this provider is known for, and the one that was just tested
  const on = old?.on?.filter((m) => models.includes(m)) || [];
  for (const m of [t.model, ...cat.models.filter((x) => models.includes(x))]) if (!on.includes(m)) on.push(m);
  const a = old || { id: 'a_' + uid(4), provider: id, connectedAt: Date.now() };
  Object.assign(a, { name: String(name || a.name || '').slice(0, 40), baseUrl: url, apiMode: t.apiMode, local, keySealed: key ? seal(key) : null, models, on, checkedAt: Date.now() });
  if (!old) config.accounts.push(a);
  if (!config.models.current || model || !parse(config.models.current)) config.models.current = ref(a.id, t.model);
  save(); return { ...publicOf(a), model: t.model };
}
/** Ask the account again which models it offers. What was switched on stays on. */
export async function refresh(accountId) {
  const a = acc(accountId); if (!a) throw fail('unknown account', 404);
  if (a.provider === CC) { await claudeCodeReady(); a.models = [...new Set([...claudecode.MODELS, ...a.models])]; }
  else {
    const t = target(ref(a.id, a.models[0] || '')), listed = await listModels(t);
    if (!listed.length) throw fail('the provider returned no models', 502);
    a.models = [...new Set([...listed, ...(a.on || [])])].slice(0, 400);
  }
  a.checkedAt = Date.now(); save(); return publicOf(a);
}
/** mode: 'auto' | 'manual' · current: "<account>:<model>" · on: { account, model, on } switches one model for automatic choice. */
export function choice({ mode, current: cur, on, add } = {}) {
  if (mode) { if (!['auto', 'manual'].includes(mode)) throw fail('unknown mode'); config.models.mode = mode; }
  if (cur != null) { const p = parse(cur); if (!p || !okModel(p.model)) throw fail('unknown model'); if (!p.account.models.includes(p.model)) p.account.models.push(p.model); config.models.current = ref(p.account.id, p.model); }
  if (add) { const a = acc(add.account); if (!a || !okModel(add.model)) throw fail('unknown model'); if (!a.models.includes(add.model)) a.models.push(add.model); if (!a.on.includes(add.model)) a.on.push(add.model); }
  if (on) { const a = acc(on.account); if (!a || !a.models.includes(on.model)) throw fail('unknown model'); a.on = (a.on || []).filter((m) => m !== on.model); if (on.on) a.on.push(on.model); }
  save(); return { mode: config.models.mode, current: current() };
}
export function disconnect(accountId) {
  const n = config.accounts.length;
  config.accounts = accountId ? config.accounts.filter((a) => a.id !== accountId) : [];
  if (!parse(config.models.current)) config.models.current = current();
  save(); return config.accounts.length < n;
}
export const isLocal = (r) => !!parse(r || current())?.account.local;

// ---- automatic choice ---------------------------------------------------------------------------------------------------------
const meta = (r) => { const p = parse(r); return p ? { name: p.account.provider === CC ? 'claude-' + p.model : p.model } : { name: r }; };
export const ratingOf = (r) => skills.rate(meta(r).name);
/** One short answer from a model, with no tools (used to classify a request). */
async function oneShot(r, system, prompt) {
  const t = target(r); if (!t || t.provider === CC) return null; // starting Claude Code only to classify would cost more time than it saves
  let out = '';
  for await (const e of stream({ target: { ...t, firstByteMs: 12000 }, caps: { images: false }, system, tools: [], messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }], effortFields: {}, signal: AbortSignal.timeout(15000) })) if (e.type === 'text_delta') out += e.text;
  return out;
}
/**
 * The model for this request. → { ref, alternates: [refs], why }
 * manual (or one model only): the chosen model. auto: the request is classified (how hard, what kind of work) and the
 * best-rated model for it is taken; the next best ones, first of another account, stand by in case it fails.
 */
export async function choose(text, ctx = {}) {
  if (ctx.model && parse(ctx.model)) return { ref: ctx.model, alternates: [], why: 'asked' };
  let all = pool();
  if (config.models.mode !== 'auto' || all.length < 2) return { ref: config.models.mode === 'auto' && all.length ? all[0] : current(), alternates: [], why: 'manual' };
  if (ctx.localOnly) { const here = all.filter((r) => isLocal(r)); if (here.length) all = here; } // a local task stays with a local model when there is one
  const order = (o) => skills.ranked(all, { ...o, meta });
  if (ctx.source === 'voice') { const o = order({ complexity: 1 }); return { ref: o[0], alternates: o.slice(1, 3), why: 'voice · fastest' }; } // speed matters most in a spoken conversation
  const t = String(text || '').trim();
  let cls = skills.guess(t), by = 'words';
  if (!(t.length < 25 && !/[?？]/.test(t)) && ctx.source !== 'routine-quick') {
    try { const out = await oneShot(order({ complexity: 1 })[0], 'You are a strict JSON classifier.', skills.CLASSIFY_PROMPT(t)); if (out) { cls = skills.readClass(out); by = 'model'; } } catch {}
  }
  const o = order(cls), first = o[0], rest = o.slice(1), other = rest.find((r) => parse(r).account.id !== parse(first).account.id);
  return { ref: first, alternates: [...new Set([other, ...rest].filter(Boolean))].slice(0, 2), why: `auto · ${cls.kind} · complexity ${cls.complexity}`, cls, by };
}
