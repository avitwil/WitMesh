// "Continue with ChatGPT": OpenAI's own sign-in for open-source apps that run on the user's device, so the agent works
// on the user's ChatGPT plan (https://developers.openai.com/siwc/token-sharing-open-source). Followed as documented:
//   · the sign-in happens in the SYSTEM BROWSER, on OpenAI's pages; WitMesh never shows a sign-in of its own and never
//     sees the password. OAuth authorization code + PKCE (S256), a public client: no client secret, no partner key.
//   · the first sign-in registers this installation (client_id=dynamic_agent_client + the app's name + an opaque id of
//     this device); the client id OpenAI issues is saved and used from then on.
//   · the callback is an HTTP listener on 127.0.0.1 (never "localhost"), started before the browser opens.
//   · tokens stay on this device, sealed (vault.mjs); never in a URL, a log or another device. Refreshes are serialized.
//   · sign-out revokes the refresh token at OpenAI, then forgets the tokens.
// Nothing here talks to ChatGPT's own backend: inference goes to https://api.openai.com/v1/responses (wire.mjs).
import http from 'node:http';
import crypto from 'node:crypto';
import { ProviderError, noteSecret } from './errors.mjs';

// The two addresses can be pointed elsewhere only by the tests' stand-in server.
const AUTH = (process.env.WITMESH_SIWC_AUTH || 'https://auth.openai.com').replace(/\/+$/, '');
export const API = (process.env.WITMESH_SIWC_API || 'https://api.openai.com/v1').replace(/\/+$/, '');
const AUTHORIZE = AUTH + '/api/accounts/authorize', TOKEN = AUTH + '/api/accounts/oauth/token';
const RESOURCE = 'https://api.openai.com/v1', SCOPE = 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct', PLAN_SCOPE = 'chatgpt.tokens.use.direct';
export const APP_NAME = 'WitMesh', USAGE_URL = 'https://chatgpt.com/settings/usage';
const PORT = 1455, PATH = '/auth/callback', WAIT_MS = 10 * 60000;

const b64u = (b) => Buffer.from(b).toString('base64url');
const form = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v != null && v !== '')).toString();
const fail = (m, status = 400) => Object.assign(new Error(m), { status });
/** An opaque, stable id for this device (never an email or a user id). */
export const newHostId = () => 'urn:uuid:' + crypto.randomUUID();

async function postForm(url, body) {
  let r; try { r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, body: form(body), signal: AbortSignal.timeout(30000) }); } catch (e) { throw new ProviderError('could not reach OpenAI: ' + (e.cause?.code || e.message), { kind: 'timeout', provider: 'ChatGPT plan' }); }
  const text = await r.text(); let j = null; try { j = JSON.parse(text); } catch {}
  if (!r.ok) throw Object.assign(new Error(String(j?.error_description || j?.error?.message || j?.message || j?.detail || (typeof j?.error === 'string' ? j.error : '') || `HTTP ${r.status}`).slice(0, 300)), { status: r.status, code: String((typeof j?.error === 'string' ? j.error : j?.error?.code) || j?.code || '') });
  return j || {};
}

// ---- the ID token is checked as the docs say: signature (OpenAI's published keys), issuer, audience, expiry, nonce
let jwks = null, jwksAt = 0;
async function keys() {
  if (jwks && Date.now() - jwksAt < 3600000) return jwks;
  const r = await fetch(AUTH + '/.well-known/jwks.json', { signal: AbortSignal.timeout(15000) }); if (!r.ok) throw fail('OpenAI\'s signing keys could not be read', 502);
  jwks = (await r.json()).keys || []; jwksAt = Date.now(); return jwks;
}
const HASH = { RS256: 'sha256', RS384: 'sha384', RS512: 'sha512', ES256: 'sha256', ES384: 'sha384', PS256: 'sha256' };
export async function checkIdToken(token, { clientId, nonce }) {
  const [h, p, s] = String(token || '').split('.'); if (!h || !p || !s) throw fail('the sign-in answer carried no valid ID token', 502);
  let head, claims; try { head = JSON.parse(Buffer.from(h, 'base64url')); claims = JSON.parse(Buffer.from(p, 'base64url')); } catch { throw fail('the ID token could not be read', 502); }
  const hash = HASH[head.alg]; if (!hash) throw fail('the ID token is signed in a way that is not accepted', 502);
  let jwk = (await keys()).find((k) => k.kid === head.kid); if (!jwk) { jwks = null; jwk = (await keys()).find((k) => k.kid === head.kid); }
  if (!jwk) throw fail('the ID token was not signed by a key OpenAI publishes', 502);
  const key = crypto.createPublicKey({ key: jwk, format: 'jwk' }), data = Buffer.from(h + '.' + p), sig = Buffer.from(s, 'base64url');
  const ok = head.alg.startsWith('ES') ? crypto.verify(hash, data, { key, dsaEncoding: 'ieee-p1363' }, sig) : head.alg.startsWith('PS') ? crypto.verify(hash, data, { key, padding: crypto.constants.RSA_PKCS1_PSS_PADDING, saltLength: crypto.constants.RSA_PSS_SALTLEN_DIGEST }, sig) : crypto.verify(hash, data, key, sig);
  if (!ok) throw fail('the ID token\'s signature is not valid', 502);
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (claims.iss !== AUTH) throw fail('the ID token came from an unexpected issuer', 502);
  if (!aud.includes(clientId)) throw fail('the ID token was issued to another app', 502);
  if (!(Number(claims.exp) * 1000 > Date.now() - 60000)) throw fail('the ID token has expired', 502);
  if (nonce && claims.nonce !== nonce) throw fail('the ID token does not belong to this sign-in', 502);
  return claims;
}

// ---- one sign-in at a time ------------------------------------------------------------------------------------------
let pending = null;
const page = (ok, he, en) => `<!doctype html><html lang="he" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>WitMesh</title><body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#0b0b0c;color:#ecebe8;font:16px/1.6 system-ui,sans-serif"><div style="max-width:420px;padding:28px;text-align:center"><div style="font-size:40px;color:${ok ? '#7fc98a' : '#d97757'}">${ok ? '✓' : '!'}</div><p>${he}</p><p dir="ltr" style="color:#a3a09a">${en}</p></div></body></html>`;
function listen(server, port) { return new Promise((res, rej) => { server.once('error', rej); server.listen(port, '127.0.0.1', () => { server.off('error', rej); res(server.address().port); }); }); }
function stop(p) { clearTimeout(p.timer); try { p.server.close(); p.server.closeAllConnections?.(); } catch {} if (pending === p) pending = null; }

/**
 * Begin a sign-in. → { id, open } — `open` is a short address on this device that sends the system browser on to
 * OpenAI. saved: { clientId, idToken, email, hostId } of the account being signed in again (omit for a first sign-in).
 * onDone(record) gets { clientId, hostId, sub, email, name, idToken, access, refresh, expiresAt, scopes } once.
 */
export async function start({ hostId, saved = null, onDone }) {
  if (pending) stop(pending);
  const id = b64u(crypto.randomBytes(9)), state = b64u(crypto.randomBytes(24)), nonce = b64u(crypto.randomBytes(24)), verifier = b64u(crypto.randomBytes(48));
  const p = { id, state: 'waiting', error: '', account: '', server: null, timer: null };
  const server = http.createServer((req, res) => handle(req, res).catch((e) => { p.state = 'error'; p.error = String(e.message || e).slice(0, 300); try { res.writeHead(500, { 'content-type': 'text/html; charset=utf-8' }).end(page(false, 'ההתחברות נכשלה. חוזרים ל-WitMesh ומנסים שוב.', 'The sign-in failed. Go back to WitMesh and try again.')); } catch {} stop(p); }));
  p.server = server;
  // the documented example port first; any free loopback port otherwise (only the port may vary between sign-ins)
  let port; try { port = await listen(server, PORT); } catch { port = await listen(server, 0); }
  const redirect = `http://127.0.0.1:${port}${PATH}`;
  const authorize = AUTHORIZE + '?' + form({
    client_id: saved?.clientId || 'dynamic_agent_client', ...(saved?.clientId ? {} : { agent_name_hint: APP_NAME }), ext_agent_host_id: hostId,
    ...(saved?.idToken ? { id_token_hint: saved.idToken } : {}), ...(saved?.email ? { login_hint: saved.email } : {}),
    response_type: 'code', redirect_uri: redirect, scope: SCOPE, resource: RESOURCE, state, nonce, code_challenge_method: 'S256', code_challenge: b64u(crypto.createHash('sha256').update(verifier).digest()),
  });
  async function handle(req, res) {
    const u = new URL(req.url, redirect), html = (code, body) => res.writeHead(code, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' }).end(body);
    if (req.method !== 'GET') return html(405, '');
    if (u.pathname === '/auth/start' && u.searchParams.get('s') === id) return res.writeHead(302, { location: authorize, 'cache-control': 'no-store' }).end();
    if (u.pathname !== PATH) return html(404, '');
    if (p.state !== 'waiting' || u.searchParams.get('state') !== state) return html(400, page(false, 'הקישור הזה לא שייך להתחברות הנוכחית.', 'This link does not belong to the current sign-in.'));
    if (u.searchParams.get('error')) {
      p.state = u.searchParams.get('error') === 'access_denied' ? 'declined' : 'error'; p.error = String(u.searchParams.get('error_description') || u.searchParams.get('error')).slice(0, 300);
      html(200, page(false, 'ההתחברות לא אושרה. אפשר לסגור את הלשונית ולחזור ל-WitMesh.', 'The sign-in was not approved. You can close this tab and go back to WitMesh.')); return stop(p);
    }
    const code = u.searchParams.get('code'); if (!code) return html(400, page(false, 'חסר קוד בתשובה.', 'The answer carried no code.'));
    p.state = 'finishing';
    const clientId = u.searchParams.get('client_id') || saved?.clientId; if (!clientId || clientId === 'dynamic_agent_client') throw fail('OpenAI did not issue a client id for this app', 502);
    const t = await postForm(TOKEN, { grant_type: 'authorization_code', client_id: clientId, code, code_verifier: verifier, redirect_uri: redirect, resource: RESOURCE });
    noteSecret(t.access_token); noteSecret(t.refresh_token); noteSecret(t.id_token);
    const claims = await checkIdToken(t.id_token, { clientId, nonce });
    const scopes = String(t.scope || u.searchParams.get('scope') || '').split(/[\s+]+/).filter(Boolean);
    if (!scopes.includes(PLAN_SCOPE) || !t.access_token) { // signed in, but the plan was not shared: no inference on this path
      p.state = 'noplan'; p.error = 'the ChatGPT plan was not shared with this app';
      html(200, page(false, 'התחברת, אבל השימוש בתוכנית ChatGPT לא אושר. חוזרים ל-WitMesh ומנסים שוב, או מחברים מפתח API.', 'You signed in, but using the ChatGPT plan was not approved. Go back to WitMesh and try again, or connect an API key.')); return stop(p);
    }
    const rec = { clientId, hostId, sub: String(claims.sub || ''), email: String(claims.email || ''), name: String(claims.name || ''), idToken: t.id_token, access: t.access_token, refresh: t.refresh_token || '', expiresAt: Date.now() + (Number(t.expires_in) || 3600) * 1000, scopes, savedAt: Date.now() };
    p.account = (await onDone(rec)) || ''; p.state = 'done';
    html(200, page(true, 'מחובר. אפשר לסגור את הלשונית ולחזור ל-WitMesh.', 'Connected. You can close this tab and go back to WitMesh.')); stop(p);
  }
  p.timer = setTimeout(() => { if (p.state === 'waiting') { p.state = 'error'; p.error = 'the sign-in was not finished in time'; } stop(p); }, WAIT_MS); p.timer.unref?.();
  pending = p; last = p;
  return { id, open: `http://127.0.0.1:${port}/auth/start?s=${id}` };
}
let last = null;
/** → { state: waiting | finishing | done | declined | noplan | error | gone, error, account } */
export const status = (id) => (last && last.id === id ? { state: last.state, error: last.error, account: last.account } : { state: 'gone', error: '', account: '' });
export function cancel(id) { if (pending && pending.id === id) { pending.state = 'error'; pending.error = 'cancelled'; stop(pending); } return { ok: true }; }

// ---- tokens ---------------------------------------------------------------------------------------------------------
const TERMINAL = /invalid_grant|invalid_refresh_token|token_expired|refresh_token_expired|refresh_token_invalidated|refresh_token_reused/;
const queue = new Map(); // one refresh at a time per session: the refresh token rotates
/**
 * A valid access token for this session, refreshed when it is about to expire. rec is the opened record; save(rec) is
 * called with the new one. A refresh OpenAI refuses for good throws { signIn: true }: the person must sign in again.
 */
export function token(key, rec, save) {
  if (rec.access && rec.expiresAt - Date.now() > 120000) { noteSecret(rec.access); return Promise.resolve(rec.access); }
  if (queue.has(key)) return queue.get(key);
  const job = (async () => {
    if (!rec.refresh) throw Object.assign(new ProviderError('the ChatGPT sign-in has expired: sign in again', { status: 401, provider: 'ChatGPT plan' }), { signIn: true });
    let t; try { t = await postForm(TOKEN, { grant_type: 'refresh_token', client_id: rec.clientId, refresh_token: rec.refresh, resource: RESOURCE }); }
    catch (e) {
      if (e instanceof ProviderError) throw e;
      if (TERMINAL.test(e.code) || TERMINAL.test(e.message)) throw Object.assign(new ProviderError('the ChatGPT sign-in is no longer valid: sign in again', { status: 401, provider: 'ChatGPT plan' }), { signIn: true });
      throw new ProviderError('the ChatGPT sign-in could not be renewed: ' + e.message, { status: e.status || 0, provider: 'ChatGPT plan' });
    }
    const next = { ...rec, access: t.access_token, refresh: t.refresh_token || rec.refresh, idToken: t.id_token || rec.idToken, expiresAt: Date.now() + (Number(t.expires_in) || 3600) * 1000, savedAt: Date.now() };
    noteSecret(next.access); noteSecret(next.refresh); await save(next); return next.access;
  })().finally(() => queue.delete(key));
  queue.set(key, job); return job;
}
/** Sign out at OpenAI: the refresh token is revoked. → true when OpenAI confirmed it. */
export async function revoke(rec) {
  if (!rec?.refresh) return false;
  try {
    const d = await (await fetch(AUTH + '/.well-known/openid-configuration', { signal: AbortSignal.timeout(15000) })).json(); if (!d.revocation_endpoint) return false;
    const r = await fetch(d.revocation_endpoint, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: form({ token: rec.refresh, token_type_hint: 'refresh_token', client_id: rec.clientId }), signal: AbortSignal.timeout(20000) });
    return r.status === 200;
  } catch { return false; }
}
/** The models this account may use on its plan (the listing itself says which ones to show). */
export async function models(access) {
  const r = await fetch(API + '/models', { headers: { authorization: 'Bearer ' + access }, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new ProviderError(`HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`, { status: r.status, provider: 'ChatGPT plan' });
  const j = await r.json();
  return (j.data || j.models || []).filter((m) => m && (m.visibility == null || m.visibility === 'list')).map((m) => String(m.id || m.slug || '')).filter(Boolean);
}
// What OpenAI's plan-usage errors mean, in words the person can act on (errors-and-recovery in the docs).
export const PLAN_ERRORS = {
  subscription_sharing_usage_limit_exceeded: { kind: 'rate_limit', text: 'the ChatGPT plan\'s usage limit is reached; manage usage at ' + USAGE_URL },
  subscription_sharing_usage_unavailable: { kind: 'overloaded', text: 'ChatGPT plan usage is not available right now' },
  subscription_sharing_user_unavailable: { kind: 'overloaded', text: 'ChatGPT plan usage is not available right now' },
  subscription_sharing_user_not_eligible: { kind: 'auth', text: 'this ChatGPT account cannot use its plan in other apps' },
  subscription_sharing_invalid_user: { kind: 'auth', text: 'the ChatGPT sign-in was not accepted' },
  subscription_sharing_unsupported_capability: { kind: 'bad_request', text: 'the ChatGPT plan does not support something this request used' },
  subscription_sharing_route_not_supported: { kind: 'bad_request', text: 'this kind of request is not supported on the ChatGPT plan' },
  chatpass_v2_scope_not_authorized: { kind: 'auth', text: 'the ChatGPT plan was not shared with this app' },
  chatpass_v2_invalid_authorization_context: { kind: 'auth', text: 'the ChatGPT sign-in was not accepted' },
};
