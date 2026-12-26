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
import { adapter } from './engine/cli/index.mjs';
import { installed as cliInstalled, older, openTerminal, homeOf } from './engine/cli/common.mjs';
import { status as boxStatus } from './engine/cli/sandbox.mjs';
import { WIN } from './store.mjs';
import { ANDROID } from './android.mjs';
import * as siwc from './engine/siwc.mjs';
import { openTarget } from './platform.mjs';
import * as skills from './modelskills.mjs';

const CC = claudecode.ID;
const isSub = (p) => p.kinds.includes('subscription');
const isSignIn = (p) => !!p?.kinds?.includes('signin');
const adOf = (p) => (p?.subscription?.cli ? adapter(p.subscription.cli) : null);
export const catalog = () => CATALOG.map((p) => ({ id: p.id, name: p.name, kinds: p.kinds, baseUrl: p.baseUrl, keyUrl: p.keyUrl, models: p.models, note: p.note, local: p.kinds.includes('local'), apiMode: p.apiMode, ...(isSignIn(p) ? { signin: true, usageUrl: siwc.USAGE_URL } : {}),
  ...(isSub(p) ? { sub: { cli: p.subscription.cli, app: p.subscription.app, vendor: p.subscription.vendor, experimental: !!p.subscription.experimental, safer: p.subscription.safer || '' } } : {}) }))
  // the user's Claude account, through the official Claude Code on this computer (no key; see claudecode.mjs)
  .concat([{ id: CC, name: 'Claude account (through Claude Code)', kinds: ['claude-code'], baseUrl: '', keyUrl: '', models: claudecode.MODELS, note: '', local: false, viaClaudeCode: true }])
  // On a phone the vendors' own programs (Claude Code, Codex, Grok Build, Antigravity) do not run: that work is done by
  // the user's linked WitBox server, whose bots the agent here asks. The entries stay in the list so the screen can say so.
  .map((p) => (ANDROID && (p.sub || p.viaClaudeCode) ? { ...p, viaServer: true } : p));
const NOT_ON_PHONE = 'this runs through a program that does not exist for a phone; link your WitBox server and its bots do this work';

const fail = (m, status = 400) => Object.assign(new Error(m), { status });
const acc = (id) => config.accounts.find((a) => a.id === id) || null;
export const ref = (accountId, model) => accountId + ':' + model;
export function parse(r) { const s = String(r || ''), i = s.indexOf(':'); if (i < 1) return null; const a = acc(s.slice(0, i)); return a ? { account: a, model: s.slice(i + 1) } : null; }
export const nameOf = (a) => a.name || (a.provider === CC ? 'Claude' : (catalogOf(a.provider)?.name || a.provider).replace(/\s*\(.*\)$/, ''));
/** Every switched-on model of every account: what automatic choice picks from. */
export const pool = () => config.accounts.flatMap((a) => (a.on || []).filter((m) => (a.models || []).includes(m)).map((m) => ref(a.id, m)));
/** The model "manual" runs on: the chosen one while it still exists, else the first there is. */
export function current() {
  const p = parse(config.models.current);
  if (p && p.model) return ref(p.account.id, p.model);
  return pool()[0] || (config.accounts[0] ? ref(config.accounts[0].id, config.accounts[0].models?.[0] || '') : '');
}
/** What the interface shows of the model in use, with no secret in it. */
export function currentPublic() { const p = parse(current()); return p ? { id: p.account.provider, account: p.account.id, model: p.model, local: !!p.account.local, hasKey: !!p.account.keySealed, name: nameOf(p.account), ...(p.account.oauthSealed ? { plan: true } : {}) } : null; }

/** What the engine needs for one call, or null when nothing is connected. The key is opened only here. */
export function target(r) {
  const p = parse(r) || parse(current()); if (!p) return null;
  const c = p.account, m = p.model;
  if (c.provider === CC) return { ref: ref(c.id, m), provider: CC, label: 'Claude Code', model: m || 'default', apiKey: '', local: false, caps: { images: false, ctxWindow: 200000 } };
  if (c.cli) { const ad = adapter(c.cli), info = c.info?.[m] || {}; return { ref: ref(c.id, m), provider: c.provider, cli: c.cli, label: nameOf(c), model: m || 'default', apiKey: '', local: false, caps: { images: false, ctxWindow: knownCtx(m) || 200000 }, efforts: info.efforts || (ad?.caps?.thinking ? ['low', 'medium', 'high'] : []) }; }
  const cat = catalogOf(c.provider) || catalogOf('custom');
  if (c.oauthSealed) return { ref: ref(c.id, m), provider: c.provider, label: nameOf(c), apiMode: 'responses', baseUrl: siwc.API, apiKey: '', token: () => planToken(c), model: m, quirks: cat.quirks || {}, local: false, plan: true, caps: { images: sees(c.provider, m), ctxWindow: knownCtx(m) || 128000 }, effort: effortOf(c.provider, 'responses', m) };
  const apiKey = c.keySealed ? open(c.keySealed) : ''; noteSecret(apiKey);
  return { ref: ref(c.id, m), provider: c.provider, label: nameOf(c), apiMode: c.apiMode || cat.apiMode, baseUrl: c.baseUrl || cat.baseUrl, apiKey, model: m, quirks: cat.quirks || {}, local: !!c.local, ...(c.local ? { firstByteMs: 30 * 60000 } : {}),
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
const publicOf = (a) => ({ account: a.id, id: a.provider, name: nameOf(a), local: !!a.local, models: a.models, on: a.on, ...(a.cli ? { cli: a.cli } : {}), ...(a.oauthSealed ? { signin: true } : {}) });

// ---- the ChatGPT plan, through OpenAI's own sign-in in the system browser (engine/siwc.mjs) -----------------------------------------
// What is kept, sealed on this device only: the client id OpenAI issued to this installation and the tokens it gave.
const planRec = (a) => JSON.parse(open(a.oauthSealed));
function planToken(a) {
  return siwc.token(a.id, planRec(a), (next) => { a.oauthSealed = seal(JSON.stringify(next)); a.needsSignIn = false; save(); })
    .catch((e) => { if (e.signIn && !a.needsSignIn) { a.needsSignIn = true; save(); } throw e; });
}
/** Opens OpenAI's sign-in in the system browser. account: sign in again to an account that exists. → { id, opened, open } */
export async function planSignIn({ account = '' } = {}) {
  const old = account ? acc(account) : null; if (account && !old?.oauthSealed) throw fail('unknown account', 404);
  if (!config.siwcHostId) { config.siwcHostId = siwc.newHostId(); save(); }
  const saved = old ? (() => { try { const r = planRec(old); return { clientId: r.clientId, idToken: r.idToken, email: r.email }; } catch { return null; } })() : null;
  const s = await siwc.start({ hostId: config.siwcHostId, saved, onDone: async (rec) => {
    let listed = []; try { listed = await siwc.models(rec.access); } catch {}
    // one account per ChatGPT identity and issued client: a second sign-in of the same one replaces its tokens, another one stands beside it
    let a = old || config.accounts.find((x) => x.oauthSealed && x.sub === rec.sub && x.clientId === rec.clientId);
    const first = !a;
    if (!a) { a = { id: 'a_' + uid(4), provider: 'chatgpt-plan', name: '', baseUrl: '', apiMode: 'responses', local: false, keySealed: null, models: [], on: [], connectedAt: Date.now() }; config.accounts.push(a); }
    Object.assign(a, { oauthSealed: seal(JSON.stringify(rec)), sub: rec.sub, clientId: rec.clientId, email: rec.email, needsSignIn: false, checkedAt: Date.now() });
    if (listed.length) a.models = [...new Set([...listed, ...(a.on || [])])].slice(0, 400);
    a.on = (a.on || []).filter((m) => a.models.includes(m)); if (!a.on.length) a.on = a.models.slice(0, first ? 2 : 1);
    if (!config.models.current || !parse(config.models.current)) config.models.current = ref(a.id, a.on[0] || a.models[0] || '');
    save(); return a.id;
  } });
  const r = await openTarget(s.open).catch((e) => ({ ok: false, error: e.message }));
  return { id: s.id, opened: !!r?.ok, open: s.open };
}
export const planStatus = (id) => siwc.status(String(id || ''));
export const planCancel = (id) => siwc.cancel(String(id || ''));
async function claudeCodeReady() {
  // nothing to store but the choice: the sign-in is Claude Code's own, and WitMesh only asks it "signed in?"
  const s = await claudecode.status();
  if (!s.installed) throw fail('Claude Code is not installed on this computer');
  if (!s.signedIn) throw fail('Claude Code is not signed in: open Claude Code and sign in there, then try again');
}

// ---- subscriptions: ChatGPT, Grok, Antigravity through the vendor's own program on this computer (engine/acp.mjs) ------------------
const hintOf = (ad) => ({ command: (WIN && ad.install.win) || ad.install.command, url: ad.install.url });
/** What is known right now about each subscription provider's program: installed? which version? how to install it. */
export async function subscriptions() {
  const out = {};
  for (const p of CATALOG) { const ad = adOf(p); if (!ad) continue; const w = await cliInstalled(ad).catch(() => null);
    out[p.id] = { ...p.subscription, installed: !!w, version: w?.version || null, minVersion: ad.minVersion, tooOld: !!(w?.version && older(w.version, ad.minVersion)), install: hintOf(ad), sandboxed: boxStatus().sandboxed, connected: config.accounts.some((a) => a.cli === ad.id) }; }
  return out;
}
const subReady = async (p) => {
  const ad = adOf(p); if (!ad) throw fail('unknown provider');
  const w = await cliInstalled(ad).catch(() => null);
  if (!w) throw fail(`${ad.name} is not installed on this device`);
  if (w.version && older(w.version, ad.minVersion)) throw fail(`${ad.name} on this device is too old: version ${ad.minVersion} or newer is needed`);
  return { ad, w };
};
/** Is somebody signed in inside the vendor's program? Asked of the program itself; only the yes/no (and what it says of the plan) is taken. */
export async function subStatus(id) {
  const p = catalogOf(id); const { ad, w } = await subReady(p);
  let st; try { st = await ad.status(); } catch (e) { throw fail(`${ad.name} did not answer: ${String(e.message || e).slice(0, 200)}`, 502); }
  return { installed: true, version: w.version, signedIn: !!st.signedIn, email: st.email || '', plan: st.plan || '' };
}
/** Opens the vendor's own sign-in in a terminal window. The sign-in is the vendor's; WitMesh sees none of it. */
export async function subSignIn(id) {
  const p = catalogOf(id); const { ad, w } = await subReady(p);
  if (p.subscription.experimental && !config.accounts.some((a) => a.cli === ad.id) && !riskOk.has(id)) throw fail('accept the risk first');
  const home = homeOf(ad.id); if (ad.prepare) try { await ad.prepare({ home }); } catch {}
  return openTerminal(ad, w.path, ad.signIn(home), ad.name);
}
const riskOk = new Set(); // experimental providers whose risk the person accepted in this run (kept with the account once it is connected)
export function subAcceptRisk(id) { const p = catalogOf(id); if (!p?.subscription?.experimental) throw fail('unknown provider'); riskOk.add(id); return { ok: true }; }
async function subModels(ad) {
  let rows = null; try { rows = await ad.listModels(); } catch {}
  if (!rows?.length) rows = ad.curated;
  return rows.slice(0, 40);
}
async function connectSub(p, { model = '', name = '', acceptRisk = false }) {
  let a = config.accounts.find((x) => x.cli === p.subscription.cli);
  if (p.subscription.experimental && !a && acceptRisk !== true && !riskOk.has(p.id)) throw fail(`${p.name} is experimental: Google has suspended accounts over other programs using the Antigravity sign-in. To connect it anyway, accept this risk. The safe route is a Google Gemini API key.`);
  const { ad } = await subReady(p);
  const st = await ad.status().catch((e) => { throw fail(`${ad.name} did not answer: ${String(e.message || e).slice(0, 200)}`, 502); });
  if (!st.signedIn) throw fail(`${ad.name} is not signed in: sign in inside ${ad.name}, then try again`);
  const rows = await subModels(ad), ids = rows.map((m) => m.id), anyDefault = rows.some((m) => m.isDefault);
  const first = !a;
  if (!a) { a = { id: 'a_' + uid(4), provider: p.id, cli: ad.id, name: '', baseUrl: '', apiMode: 'cli', local: false, keySealed: null, models: [], on: [], connectedAt: Date.now(), ...(p.subscription.experimental ? { riskAcceptedAt: Date.now() } : {}) }; config.accounts.push(a); }
  a.name = String(name || a.name || '').slice(0, 40);
  a.models = [...new Set([...ids, ...(a.on || []).filter((m) => okModel(m))])];
  a.info = Object.fromEntries(rows.map((m) => [m.id, { name: m.name || m.id, ...(m.efforts?.length ? { efforts: m.efforts } : {}), ...(m.desc ? { desc: m.desc } : {}) }]));
  if (first) a.on = rows.filter((m, i) => (anyDefault ? m.isDefault : i < 2)).map((m) => m.id);
  a.on = (a.on || []).filter((m) => a.models.includes(m)); if (!a.on.length && a.models[0]) a.on = [a.models[0]];
  a.plan = { email: st.email || '', plan: st.plan || '' }; a.checkedAt = Date.now();
  const m = okModel(model) && a.models.includes(model) ? model : a.on[0];
  if (!config.models.current || model || !parse(config.models.current)) config.models.current = ref(a.id, m);
  save(); return { ...publicOf(a), model: m };
}
/** Sign out inside the vendor's program (its own command). The account stays in the list until it is disconnected. */
export async function subSignOut(accountId) {
  const a = acc(accountId); if (!a?.cli) throw fail('unknown account', 404);
  try { await adapter(a.cli).logout(); } catch (e) { throw fail('Signing out failed: ' + String(e.message || e).slice(0, 200)); }
  return { ok: true };
}
// The usage limits of a subscription, as the vendor's own program reports them; asked at most once in five minutes.
const quotaCache = new Map();
export async function quotas(force = false) {
  const subs = config.accounts.filter((a) => a.cli && typeof adapter(a.cli)?.quota === 'function');
  return Promise.all(subs.map(async (a) => {
    const hit = quotaCache.get(a.id); if (hit && !force && Date.now() - hit.t < (hit.v.error ? 60000 : 5 * 60000)) return hit.v;
    const ad = adapter(a.cli), base = { account: a.id, name: nameOf(a), vendor: ad.vendor, app: ad.name }; let v;
    try {
      const q = await Promise.race([ad.quota(), new Promise((_, no) => setTimeout(() => no(new Error('no answer in time')), 45000).unref?.())]);
      const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? Math.max(0, Math.min(100, x)) : 0);
      v = { ...base, plan: String(q.plan || '').slice(0, 40), windows: (q.windows || []).slice(0, 12).map((w) => ({ group: String(w.group || '').slice(0, 60), minutes: Number(w.minutes) || 0, period: String(w.period || '').slice(0, 20), used: num(w.used), resetsAt: Number(w.resetsAt) || null })), fetched: Date.now() };
    } catch (e) { v = { ...base, error: String(e.message || e).slice(0, 200), fetched: Date.now() }; }
    quotaCache.set(a.id, { t: Date.now(), v }); return v;
  }));
}

// ---- local model servers that answer on this device right now (nothing is saved) ------------------------------------------------------
export async function detectLocal() {
  const cands = [['ollama', 'http://127.0.0.1:11434/v1'], ['lmstudio', 'http://127.0.0.1:1234/v1']];
  const oh = String(process.env.OLLAMA_HOST || '').trim(); if (oh) { const u = (/^https?:\/\//.test(oh) ? oh : 'http://' + (oh.includes(':') ? oh : oh + ':11434')).replace(/\/+$/, '').replace(/\/\/0\.0\.0\.0/, '//127.0.0.1') + '/v1'; if (isLocalUrl(u)) cands.unshift(['ollama', u]); }
  const found = [];
  await Promise.all([...new Map(cands.map((x) => [x[1], x])).values()].map(async ([prov, baseUrl]) => {
    try { const r = await fetch(baseUrl + '/models', { signal: AbortSignal.timeout(2500) }); if (!r.ok) return; const j = await r.json(); found.push({ provider: prov, baseUrl, models: (j.data || j.models || []).map(readListed).filter((m) => m && m.chat).map((m) => m.id), connected: config.accounts.some((a) => a.provider === prov && (a.baseUrl || '') === baseUrl) }); } catch {}
  }));
  return { found: found.sort((a, b) => a.provider.localeCompare(b.provider)) };
}

// ---- can this model really use tools? one scripted round trip decides: full (it called the tool and used the answer), chat (it did not)
export async function probe(accountId, model) {
  const a = acc(accountId); if (!a || !a.models.includes(model)) throw fail('unknown model', 404);
  const t = target(ref(a.id, model)); let tier = 'chat', why = '';
  if (t.cli || t.provider === CC) tier = 'full'; // these programs carry tools by design
  else {
    const tools = [{ name: 'lookup_code', description: 'Returns the secret code for a name.', schema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] } }];
    const messages = [{ role: 'user', content: [{ type: 'text', text: 'Use the lookup_code tool for the name "maple", then answer with the code only.' }] }];
    try {
      let content = [];
      for await (const e of stream({ target: { ...t, firstByteMs: t.local ? 180000 : 45000 }, caps: { images: false }, system: 'You are a test assistant. Use the tools you are given.', tools, messages, effortFields: {}, signal: AbortSignal.timeout(t.local ? 240000 : 90000) })) if (e.type === 'done') content = e.content;
      const call = content.find((x) => x.type === 'tool_use' && x.name === 'lookup_code');
      if (!call) why = 'the model answered without calling the tool';
      else {
        messages.push({ role: 'assistant', content }, { role: 'tool', id: call.id, name: 'lookup_code', content: [{ type: 'text', text: 'QX-4471' }] });
        let said = '';
        for await (const e of stream({ target: { ...t, firstByteMs: t.local ? 180000 : 45000 }, caps: { images: false }, system: 'You are a test assistant. Use the tools you are given.', tools, messages, effortFields: {}, signal: AbortSignal.timeout(t.local ? 240000 : 90000) })) if (e.type === 'text_delta') said += e.text;
        if (/QX-?4471/i.test(said)) tier = 'full'; else why = 'the model called the tool but did not use its answer';
      }
    } catch (e) { why = String(e.message || e).slice(0, 200); if (e.status === 401 || e.status === 403) throw e; }
  }
  a.tier = { ...(a.tier || {}), [model]: { tier, why, at: Date.now() } }; save();
  return { account: a.id, model, tier, why };
}

/**
 * Connect an account (or connect again one that exists: the same provider at the same address). It is checked with
 * one tiny request before anything is saved. → { account, id, model, local, models, on }
 */
export async function connect({ id, apiKey = '', baseUrl = '', model = '', apiMode = '', name = '', account = '', acceptRisk = false }) {
  if (ANDROID && (id === CC || isSub(catalogOf(id) || {}))) throw fail(NOT_ON_PHONE);
  if (id === CC) {
    await claudeCodeReady();
    let a = config.accounts.find((x) => x.provider === CC);
    const m = okModel(model) ? model : a ? parse(config.models.current)?.account === a && parse(config.models.current).model || 'default' : 'default';
    if (!a) { a = { id: 'a_' + uid(4), provider: CC, name: '', baseUrl: '', apiMode: '', local: false, keySealed: null, models: [...claudecode.MODELS], on: claudecode.MODELS.filter((x) => x !== 'default'), connectedAt: Date.now() }; config.accounts.push(a); }
    if (!a.models.includes(m)) a.models.push(m);
    if (!config.models.current || model) config.models.current = ref(a.id, m);
    save(); return { ...publicOf(a), model: m };
  }
  const cat = catalogOf(id); if (!cat) throw fail('unknown provider');
  if (isSignIn(cat)) throw fail('this account is connected by signing in, not with a key');
  if (isSub(cat)) return connectSub(cat, { model, name, acceptRisk });
  if (apiMode && !['chat', 'responses', 'anthropic'].includes(apiMode)) throw fail('unknown protocol');
  const url = (baseUrl || cat.baseUrl || '').trim(); if (!url) throw fail('an address is needed for this provider');
  const local = cat.kinds.includes('local') || isLocalUrl(url);
  // `account` names the connection to change in place (a new key, a new address, a new name); otherwise the same provider at the same address
  const old = (account && config.accounts.find((x) => x.id === account && x.provider === id)) || config.accounts.find((x) => x.provider === id && (x.baseUrl || '') === url);
  if (!local && !apiKey && !old?.keySealed) throw fail('an API key is needed');
  const key = apiKey || (old?.keySealed ? open(old.keySealed) : '');
  const t = { provider: id, label: cat.name, apiMode: apiMode || old?.apiMode || cat.apiMode, baseUrl: url, apiKey: key, model, quirks: cat.quirks || {}, local, firstByteMs: local ? 120000 : 30000 };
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
  else if (a.cli) return connectSub(catalogOf(a.provider), { name: a.name });
  else if (a.oauthSealed) { const listed = await siwc.models(await planToken(a)); if (!listed.length) throw fail('OpenAI returned no models for this plan', 502); a.models = [...new Set([...listed, ...(a.on || [])])].slice(0, 400); }
  else {
    const t = target(ref(a.id, a.models[0] || '')), listed = await listModels(t);
    if (!listed.length) throw fail('the provider returned no models', 502);
    a.models = [...new Set([...listed, ...(a.on || [])])].slice(0, 400);
  }
  a.checkedAt = Date.now(); save(); return publicOf(a);
}
/** Rename an account (the name shown in the lists). */
export function rename(accountId, name) { const a = acc(accountId); if (!a) throw fail('unknown account', 404); a.name = String(name || '').trim().slice(0, 40); save(); return publicOf(a); }
export const EFFORTS = ['auto', 'low', 'medium', 'high', 'xhigh', 'max'];
/** mode: 'auto' | 'manual' · effort: one of EFFORTS · fallback: [refs] tried, in order, when the chosen model fails · current: "<account>:<model>" · on: { account, model, on } switches one model for automatic choice. */
export function choice({ mode, current: cur, on, add, effort, fallback } = {}) {
  if (effort != null) { if (!EFFORTS.includes(effort)) throw fail('unknown effort'); config.models.effort = effort; }
  if (fallback != null) { if (!Array.isArray(fallback)) throw fail('fallback is a list'); config.models.fallback = [...new Set(fallback.map(String))].filter((r) => { const p = parse(r); return p && p.account.models.includes(p.model); }).slice(0, 8); }
  if (mode) { if (!['auto', 'manual'].includes(mode)) throw fail('unknown mode'); config.models.mode = mode; }
  if (cur != null) { const p = parse(cur); if (!p || !okModel(p.model)) throw fail('unknown model'); if (!p.account.models.includes(p.model)) p.account.models.push(p.model); config.models.current = ref(p.account.id, p.model); }
  if (add) { const a = acc(add.account); if (!a || !okModel(add.model)) throw fail('unknown model'); if (!a.models.includes(add.model)) a.models.push(add.model); if (!a.on.includes(add.model)) a.on.push(add.model); }
  if (on) { const a = acc(on.account); if (!a || !a.models.includes(on.model)) throw fail('unknown model'); a.on = (a.on || []).filter((m) => m !== on.model); if (on.on) a.on.push(on.model); }
  save(); return { mode: config.models.mode, current: current(), effort: config.models.effort || 'auto', fallback: fallbackList() };
}
/** The person's own fallback order: models that still exist. */
export const fallbackList = () => (config.models.fallback || []).filter((r) => { const p = parse(r); return p && p.account.models.includes(p.model); });
export async function disconnect(accountId) {
  const n = config.accounts.length;
  // a ChatGPT sign-in is signed out at OpenAI first (its refresh token revoked), then forgotten here
  let revoked = true;
  for (const a of config.accounts.filter((x) => x.oauthSealed && (!accountId || x.id === accountId))) { let rec = null; try { rec = planRec(a); } catch {} if (!(await siwc.revoke(rec))) revoked = false; }
  config.accounts = accountId ? config.accounts.filter((a) => a.id !== accountId) : [];
  if (!parse(config.models.current)) config.models.current = current();
  save(); return { removed: config.accounts.length < n, revoked };
}
export const isLocal = (r) => !!parse(r || current())?.account.local;

// ---- automatic choice ---------------------------------------------------------------------------------------------------------
const meta = (r) => { const p = parse(r); return p ? { name: p.account.provider === CC ? 'claude-' + p.model : p.model } : { name: r }; };
export const ratingOf = (r) => skills.rate(meta(r).name);
/** The thinking level for a turn: the person's choice, or (auto) by how hard the request was judged to be. '' = the model's own default. */
export function effortFor(cls) { const e = config.models.effort || 'auto'; return e !== 'auto' ? e : cls?.complexity >= 4 ? 'high' : cls?.complexity === 1 ? 'low' : ''; }
/** The model for one kind of work, out of the ones the user switched on (or the chosen one, in manual mode). */
export function forKind(kind, complexity = 2, { localOnly = false } = {}) {
  if (localOnly) { const here = pool().filter((r) => isLocal(r)); return here.length > 1 && config.models.mode === 'auto' ? skills.ranked(here, { kind, complexity, meta })[0] : here[0] || (isLocal(current()) ? current() : null); }
  const all = pool(); return config.models.mode !== 'auto' || all.length < 2 ? (config.models.mode === 'auto' && all.length ? all[0] : current()) : skills.ranked(all, { kind, complexity, meta })[0]; }
/** One short answer from a model, with no tools (used to classify a request). */
async function oneShot(r, system, prompt) {
  const t = target(r); if (!t || t.provider === CC || t.cli) return null; // starting Claude Code only to classify would cost more time than it saves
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
  const r = await choose0(text, ctx), fb = fallbackList().filter((x) => x !== r.ref && !r.alternates.includes(x));
  return { ...r, alternates: [...r.alternates, ...fb].slice(0, 8) };
}
async function choose0(text, ctx) {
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
