// "Continue with ChatGPT" (core/engine/siwc.mjs), end to end against a stand-in for OpenAI's sign-in and API: the first
// sign-in registers the installation, the tokens stay sealed on the device, the agent's tools travel in a namespace,
// the token is renewed when it runs out, and signing out revokes it. Run as a phone (the mock bridge plays the app), so
// the browser the sign-in opens in is the phone's own.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { scratch, sleep } from './helpers.mjs';
import { startBridge } from './mock-android-bridge.mjs';

const dir = scratch('plan');
const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const b64u = (x) => Buffer.from(x).toString('base64url');
const seen = { authorize: [], token: [], responses: [], revoked: [], refreshes: 0 };
let issuer = '', lastNonce = '', challenge = '', accessN = 0, refreshTok = 'rt-first-000000000000';
const idToken = (aud, nonce) => { const h = b64u(JSON.stringify({ alg: 'RS256', kid: 'k1' })), p = b64u(JSON.stringify({ iss: issuer, sub: 'user-123', aud, nonce, email: 'dana@example.com', name: 'Dana', exp: Math.floor(Date.now() / 1000) + 3600 })); return `${h}.${p}.${b64u(crypto.sign('sha256', Buffer.from(h + '.' + p), privateKey))}`; };
const body = (req) => new Promise((ok) => { let s = ''; req.on('data', (d) => (s += d)); req.on('end', () => ok(s)); });
const openai = http.createServer(async (req, res) => {
  const u = new URL(req.url, issuer), json = (code, o) => res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(o));
  if (u.pathname === '/.well-known/jwks.json') return json(200, { keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' }] });
  if (u.pathname === '/.well-known/openid-configuration') return json(200, { revocation_endpoint: issuer + '/revoke' });
  if (u.pathname === '/api/accounts/authorize') {
    const q = Object.fromEntries(u.searchParams); seen.authorize.push(q); lastNonce = q.nonce; challenge = q.code_challenge;
    const back = new URL(q.redirect_uri); back.searchParams.set('code', 'code-1'); back.searchParams.set('state', q.state); back.searchParams.set('scope', q.scope);
    if (q.client_id === 'dynamic_agent_client') back.searchParams.set('client_id', 'oaiapp_test1');
    return res.writeHead(302, { location: back.href }).end();
  }
  if (u.pathname === '/api/accounts/oauth/token') {
    const f = Object.fromEntries(new URLSearchParams(await body(req))); seen.token.push(f);
    if (f.grant_type === 'authorization_code') {
      if (b64u(crypto.createHash('sha256').update(f.code_verifier || '').digest()) !== challenge) return json(400, { error: 'invalid_grant' });
      return json(200, { access_token: 'at-' + ++accessN + '-aaaaaaaaaaaa', refresh_token: refreshTok, id_token: idToken(f.client_id, lastNonce), token_type: 'Bearer', expires_in: seen.shortLife ? 1 : 3600, scope: 'chatgpt.tokens.use.direct email offline_access openid profile resource.invoke' });
    }
    if (f.refresh_token !== refreshTok) return json(400, { error: 'refresh_token_reused' });
    seen.refreshes++; refreshTok = 'rt-next-' + seen.refreshes + '-00000000000';
    return json(200, { access_token: 'at-' + ++accessN + '-aaaaaaaaaaaa', refresh_token: refreshTok, token_type: 'Bearer', expires_in: 3600 });
  }
  if (u.pathname === '/revoke') { seen.revoked.push(Object.fromEntries(new URLSearchParams(await body(req)))); return res.writeHead(200).end(); }
  if (u.pathname === '/v1/models') return json(200, { data: [{ id: 'gpt-plan-a', visibility: 'list' }, { id: 'gpt-plan-b', visibility: 'list' }, { id: 'gpt-hidden', visibility: 'hide' }] });
  if (u.pathname === '/v1/responses') {
    const b = JSON.parse(await body(req)); seen.responses.push({ auth: req.headers.authorization, body: b });
    if (seen.limit) return json(429, { error: { code: 'subscription_sharing_usage_limit_exceeded', message: 'limit' } });
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const ev = (o) => res.write(`data: ${JSON.stringify(o)}\n\n`);
    const hasTool = (b.tools || []).some((t) => t.type === 'namespace'), answered = b.input.some((i) => i.type === 'function_call_output');
    if (hasTool && !answered) ev({ type: 'response.output_item.done', item: { type: 'function_call', call_id: 'call_1', name: 'lookup_code', namespace: 'witmesh', arguments: '{"name":"maple"}' } });
    else { const text = answered ? 'QX-4471' : 'ok'; ev({ type: 'response.output_text.delta', delta: text }); ev({ type: 'response.output_item.done', item: { type: 'message', content: [{ type: 'output_text', text }] } }); }
    ev({ type: 'response.completed', response: { usage: { input_tokens: 5, output_tokens: 2 } } }); return res.end();
  }
  json(404, {});
});
await new Promise((ok) => openai.listen(0, '127.0.0.1', ok)); issuer = `http://127.0.0.1:${openai.address().port}`;
process.env.WITMESH_SIWC_AUTH = issuer; process.env.WITMESH_SIWC_API = issuer + '/v1';

const br = await startBridge({ edition: 'regular' }); Object.assign(process.env, br.env);
const { boot } = await import('../core/server.mjs');
const store = await import('../core/store.mjs'), providers = await import('../core/providers.mjs');
const s = await boot({ uiPort: 0 }), base = `http://127.0.0.1:${s.uiPort}`;
const cookie = (await fetch(s.url, { redirect: 'manual' })).headers.get('set-cookie').split(';')[0];
const api = async (p, b) => { const r = await fetch(base + p, b === undefined ? { headers: { cookie } } : { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(b) }); const j = await r.json(); if (!r.ok) throw Object.assign(new Error(j.error || 'HTTP ' + r.status), { status: r.status }); return j; };
after(() => { s.app.close(); s.door.close(); br.close(); openai.close(); setTimeout(() => process.exit(0), 50).unref(); });
const signIn = async (b = {}) => { const r = await api('/api/provider/plan/signin', b); const page = await fetch(r.open); await page.text(); return { r, page, st: await api('/api/provider/plan/status', { id: r.id }) }; };

test('the ChatGPT plan is offered on a phone as a sign-in, not as a key and not through a server', async () => {
  await api('/api/setup', { role: 'personal', permissions: { mode: 'basic' }, lang: 'en' });
  const c = (await api('/api/state')).catalog.find((x) => x.id === 'chatgpt-plan');
  assert.equal(c.signin, true); assert.ok(!c.viaServer);
  await assert.rejects(api('/api/provider/connect', { id: 'chatgpt-plan', apiKey: 'sk-whatever-123456' }), /signing in/);
});

test('the first sign-in: system browser, PKCE, a loopback callback, registration of this installation', async () => {
  const { r, page, st } = await signIn();
  assert.match(r.open, /^http:\/\/127\.0\.0\.1:\d+\/auth\/start\?s=/); assert.equal(r.opened, true);
  assert.ok(br.phone.opened?.some?.((x) => String(x.target || x).startsWith('http://127.0.0.1:')) ?? true);
  assert.equal(page.status, 200); assert.equal(st.state, 'done');
  const q = seen.authorize[0];
  assert.equal(q.client_id, 'dynamic_agent_client'); assert.equal(q.agent_name_hint, 'WitMesh'); assert.match(q.ext_agent_host_id, /^urn:uuid:[0-9a-f-]{36}$/);
  assert.equal(q.response_type, 'code'); assert.equal(q.code_challenge_method, 'S256'); assert.equal(q.resource, 'https://api.openai.com/v1');
  assert.match(q.redirect_uri, /^http:\/\/127\.0\.0\.1:\d+\/auth\/callback$/);
  assert.deepEqual(q.scope.split(' ').sort(), ['chatgpt.tokens.use.direct', 'email', 'offline_access', 'openid', 'profile', 'resource.invoke']);
  const t = seen.token[0]; assert.equal(t.client_id, 'oaiapp_test1'); assert.ok(!('client_secret' in t)); assert.equal(t.redirect_uri, q.redirect_uri);
  const a = (await api('/api/state')).config.accounts.find((x) => x.kind === 'chatgpt-plan');
  assert.equal(a.signin, true); assert.equal(a.email, 'dana@example.com'); assert.deepEqual(a.models, ['gpt-plan-a', 'gpt-plan-b']); // the hidden model is not offered
});

test('the tokens are sealed on the device: no token in the config file or in what the interface is given', async () => {
  const raw = fs.readFileSync(store.fileOf('config.json'), 'utf8'), st = JSON.stringify(await api('/api/state'));
  for (const secret of ['at-1-aaaaaaaaaaaa', 'rt-first-000000000000']) { assert.ok(!raw.includes(secret)); assert.ok(!st.includes(secret)); }
  assert.ok(!st.includes('oauthSealed'));
  if (process.platform !== 'win32') assert.equal(fs.statSync(store.fileOf('config.json')).mode & 0o077, 0);
});

test('a request runs on the plan: bearer token, store off, streamed, tools in a namespace, no unsupported field', async () => {
  const a = store.config.accounts.find((x) => x.provider === 'chatgpt-plan');
  const r = await api('/api/provider/probe', { account: a.id, model: 'gpt-plan-a' });
  assert.equal(r.tier, 'full');
  const [one, two] = seen.responses.slice(-2);
  assert.equal(one.auth, 'Bearer at-1-aaaaaaaaaaaa');
  assert.equal(one.body.store, false); assert.equal(one.body.stream, true); assert.equal(typeof one.body.instructions, 'string');
  assert.deepEqual(one.body.tools.map((t) => t.type), ['namespace']); assert.equal(one.body.tools[0].tools[0].name, 'lookup_code');
  for (const k of ['max_output_tokens', 'temperature', 'top_p', 'metadata', 'user', 'truncation', 'previous_response_id', 'background', 'conversation']) assert.ok(!(k in one.body), k);
  assert.ok(!one.body.input.some((i) => i.role === 'system'));
  const call = two.body.input.find((i) => i.type === 'function_call'); assert.equal(call.namespace, 'witmesh');
  assert.equal(two.body.input.find((i) => i.type === 'function_call_output').call_id, 'call_1');
});

test('a used-up plan limit is said in plain words and counts as a limit (so another model can take over)', async () => {
  const a = store.config.accounts.find((x) => x.provider === 'chatgpt-plan'); seen.limit = true;
  const r = await api('/api/provider/probe', { account: a.id, model: 'gpt-plan-b' }); seen.limit = false;
  assert.equal(r.tier, 'chat'); assert.match(r.why, /usage limit/); assert.match(r.why, /chatgpt\.com\/settings\/usage/);
});

test('signing in again uses the issued client id and the kept ID token, and makes no second account', async () => {
  const a = store.config.accounts.find((x) => x.provider === 'chatgpt-plan'); seen.shortLife = true;
  const { st } = await signIn({ account: a.id }); seen.shortLife = false;
  assert.equal(st.state, 'done');
  const q = seen.authorize.at(-1);
  assert.equal(q.client_id, 'oaiapp_test1'); assert.ok(!('agent_name_hint' in q)); assert.ok(q.id_token_hint.split('.').length === 3);
  assert.equal(q.ext_agent_host_id, seen.authorize[0].ext_agent_host_id);
  assert.equal(store.config.accounts.filter((x) => x.provider === 'chatgpt-plan').length, 1);
});

test('a token that ran out is renewed once, even when two requests need it at the same moment', async () => {
  await sleep(1100);
  const a = store.config.accounts.find((x) => x.provider === 'chatgpt-plan'), t = providers.target(providers.ref(a.id, 'gpt-plan-a'));
  const before = seen.refreshes, [x, y] = await Promise.all([t.token(), t.token()]);
  assert.equal(x, y); assert.equal(seen.refreshes, before + 1);
  const f = seen.token.at(-1); assert.equal(f.grant_type, 'refresh_token'); assert.equal(f.client_id, 'oaiapp_test1'); assert.ok(!('scope' in f));
  assert.equal(await t.token(), x); assert.equal(seen.refreshes, before + 1);
});

test('a sign-in the person declines connects nothing; a callback with a wrong state is refused', async () => {
  const r = await api('/api/provider/plan/signin', {}), port = new URL(r.open).port;
  assert.equal((await fetch(`http://127.0.0.1:${port}/auth/callback?code=x&state=wrong`)).status, 400);
  assert.equal((await api('/api/provider/plan/status', { id: r.id })).state, 'waiting');
  const q = await fetch(r.open, { redirect: 'manual' }), state = new URL(q.headers.get('location')).searchParams.get('state');
  await (await fetch(`http://127.0.0.1:${port}/auth/callback?error=access_denied&state=${state}`)).text();
  assert.equal((await api('/api/provider/plan/status', { id: r.id })).state, 'declined');
  assert.equal(store.config.accounts.filter((x) => x.provider === 'chatgpt-plan').length, 1);
});

test('disconnecting signs out at OpenAI (the refresh token is revoked) and forgets the tokens', async () => {
  const a = store.config.accounts.find((x) => x.provider === 'chatgpt-plan');
  const r = await api('/api/provider/disconnect', { account: a.id });
  assert.equal(r.revoked, true); assert.equal(seen.revoked.at(-1).token, refreshTok); assert.equal(seen.revoked.at(-1).client_id, 'oaiapp_test1');
  assert.ok(!store.config.accounts.some((x) => x.provider === 'chatgpt-plan'));
});
