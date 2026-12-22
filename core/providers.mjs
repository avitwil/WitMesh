// The model provider the user connected ON THIS DEVICE. The key is sealed here (vault.mjs) with a key that exists only
// on this device; no mesh endpoint reads this file, and another device that wants work done here uses this device's
// connection without ever seeing it. A second device connects its own provider.
import { config, save } from './store.mjs';
import { seal, open } from './vault.mjs';
import { CATALOG, provider as catalogOf, knownCtx, sees, effortOf, isLocalUrl, readListed } from './engine/registry.mjs';
import { stream } from './engine/wire.mjs';
import { ProviderError, noteSecret } from './engine/errors.mjs';

export const catalog = () => CATALOG.filter((p) => !p.kinds.includes('subscription')).map((p) => ({ id: p.id, name: p.name, kinds: p.kinds, baseUrl: p.baseUrl, keyUrl: p.keyUrl, models: p.models, note: p.note, local: p.kinds.includes('local') }));

/** What the engine needs for one call, or null when nothing is connected. The key is opened only here. */
export function target(model) {
  const c = config.provider; if (!c) return null;
  const cat = catalogOf(c.id) || catalogOf('custom');
  const apiKey = c.keySealed ? open(c.keySealed) : ''; noteSecret(apiKey);
  const m = model || c.model;
  return { provider: c.id, label: cat.name, apiMode: c.apiMode || cat.apiMode, baseUrl: c.baseUrl || cat.baseUrl, apiKey, model: m, quirks: cat.quirks || {}, local: !!c.local,
    headers: (c.apiMode || cat.apiMode) === 'anthropic' ? {} : undefined,
    caps: { images: sees(c.id, m), ctxWindow: knownCtx(m) || 128000 }, effort: effortOf(c.id, c.apiMode || cat.apiMode, m) };
}
export const isLocal = () => !!config.provider?.local;

async function listModels(t) {
  const base = t.baseUrl.replace(/\/+$/, ''), url = t.apiMode === 'anthropic' ? base + (base.endsWith('/v1') ? '' : '/v1') + '/models' : base + '/models';
  const headers = t.apiMode === 'anthropic' ? { 'x-api-key': t.apiKey, 'anthropic-version': '2023-06-01' } : t.apiKey ? { authorization: 'Bearer ' + t.apiKey } : {};
  const r = await fetch(url, { headers, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new ProviderError(`HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`, { status: r.status, provider: t.label });
  const j = await r.json();
  return (j.data || j.models || []).map(readListed).filter((m) => m && m.chat).map((m) => m.id);
}

/** Connect (or replace) the provider. Checks it with one tiny request before anything is saved. */
export async function connect({ id, apiKey = '', baseUrl = '', model = '', apiMode = '' }) {
  const cat = catalogOf(id); if (!cat || cat.kinds.includes('subscription')) throw new Error('unknown provider');
  const url = (baseUrl || cat.baseUrl || '').trim(); if (!url) throw new Error('an address is needed for this provider');
  const local = cat.kinds.includes('local') || isLocalUrl(url);
  if (!local && !apiKey && !config.provider?.keySealed) throw new Error('an API key is needed');
  const key = apiKey || (config.provider?.id === id && config.provider.keySealed ? open(config.provider.keySealed) : '');
  const t = { provider: id, label: cat.name, apiMode: apiMode || cat.apiMode, baseUrl: url, apiKey: key, model, quirks: cat.quirks || {}, local, firstByteMs: local ? 120000 : 30000 };
  noteSecret(key);
  let models = []; try { models = await listModels(t); } catch (e) { if (e.status === 401 || e.status === 403) throw e; }
  t.model = model || cat.models.find((m) => !models.length || models.includes(m)) || models[0] || '';
  if (!t.model) throw new Error('no model was found on this connection; type a model name');
  let ok = false;
  for await (const e of stream({ target: t, caps: { images: false }, system: 'Reply with the single word: ok', tools: [], messages: [{ role: 'user', content: [{ type: 'text', text: 'ok?' }] }], effortFields: {} })) if (e.type === 'done') ok = true;
  if (!ok) throw new Error('the provider did not answer');
  config.provider = { id, model: t.model, baseUrl: url, apiMode: t.apiMode, local, keySealed: key ? seal(key) : null, models: [...new Set([...models, ...cat.models])].slice(0, 200), connectedAt: Date.now() };
  save(); return { id, model: t.model, local, models: config.provider.models };
}
export function setModel(model) { if (!config.provider) throw new Error('no provider'); config.provider.model = String(model); save(); }
export function disconnect() { config.provider = null; save(); }
