// The CLI engine: a turn runs on another vendor's subscription by driving that vendor's own command-line agent as an
// external runtime (WitBox's server/engine/acp.mjs, in the shape WitMesh's agent loop uses). The agent's built-in tools
// are switched off and WitMesh's tools are handed to it through our MCP endpoint (mcp.mjs), so what it can do — and what
// the permissions and approvals decide — is the same as on every other provider. The person signs in inside the vendor's
// program; WitMesh never sees or handles the vendor's credentials, and the program itself is run as it was published.
// Most agents speak the Agent Client Protocol (https://agentclientprotocol.com) — the driver below; Codex speaks its
// own app-server protocol (cli/codex.mjs). A driver is { start(resume) → sessionId, prompt(text) → { stop },
// cancel(), onNotify(msg), onRequest(msg) }.
import fs from 'node:fs';
import path from 'node:path';
import * as mcp from './mcp.mjs';
import { ProviderError, classify } from './errors.mjs';
import { VERSION, DATA } from '../store.mjs';
import { start as startRpc, RpcError } from './cli/rpc.mjs';
import { adapter } from './cli/index.mjs';
import { installed, older, homeOf, sockDir, workDir, env as cleanEnv, launch } from './cli/common.mjs';
import { earlier } from '../claudecode.mjs';

const SERVER = 'witmesh';
const abortErr = () => { const e = new Error('aborted'); e.name = 'AbortError'; return e; };

// ---- failures, in the agent loop's terms and in words for the person
const WHY = {
  login: ['auth', (a) => [`לא מחוברים ל-${a.vendor}. מתחברים בתוך ${a.name}: הגדרות ← מודלים וחשבונות.`, `Not signed in to ${a.vendor}. Sign in inside ${a.name}: Settings → Models and accounts.`]],
  plan: ['billing', (a) => [`המנוי של החשבון ב-${a.vendor} לא כולל את ${a.name}, או שהוא לא פעיל.`, `This account's ${a.vendor} plan does not include ${a.name}, or it is not active.`]],
  rate: ['rate_limit', (a) => [`הגענו למכסת השימוש של המנוי ב-${a.vendor}.`, `The usage limit of the ${a.vendor} subscription was reached.`]],
  down: ['overloaded', (a) => [`השירות של ${a.vendor} לא זמין כרגע.`, `${a.vendor}'s service is unavailable right now.`]],
  missing: ['model_not_found', (a) => [`${a.name} לא מותקן במכשיר הזה. ההוראות בהגדרות ← מודלים וחשבונות.`, `${a.name} is not installed on this device. See Settings → Models and accounts.`]],
  old: ['model_not_found', (a) => [`הגרסה של ${a.name} במכשיר ישנה מדי (נדרשת ${a.minVersion} ומעלה).`, `${a.name} on this device is too old (${a.minVersion} or newer is needed).`]],
  crash: ['server_error', (a) => [`${a.name} נסגר באמצע העבודה.`, `${a.name} stopped in the middle of the work.`]],
  hang: ['timeout', (a) => [`${a.name} הפסיק להגיב.`, `${a.name} stopped responding.`]],
};
const RX = [
  ['login', /authentication required|not (logged|signed) in|please (log|sign) in|unauthori[sz]ed|\b401\b|invalid.{0,12}(token|credential)|login required/i],
  ['plan', /not eligible|subscription required|plan (does not|doesn't) include|not included in your plan|upgrade your plan|payment required|\b402\b|out of credits|service has been disabled in this account/i],
  ['rate', /rate.?limit|usage limit|quota|too many requests|\b429\b|resource.?exhausted|limit reached|hit your .{0,20}limit/i],
  ['down', /overloaded|capacity|service unavailable|\b503\b|\b529\b/i],
];
/** A failure of the agent as a ProviderError: why = login | plan | rate | down | missing | old | crash | hang, or null to classify the text. */
export function cliError(ad, why, detail = '') {
  detail = String(detail || '').trim();
  if (!why) why = ad.errorOf?.(detail) || (RX.find(([, re]) => re.test(detail)) || [])[0] || null;
  const [kind, words] = WHY[why] || [classify(detail), null];
  const e = new ProviderError(detail || why || 'error', { kind, provider: ad.name });
  if (words) { const [he, en] = words(ad); e.hint = { he, en }; }
  e.why = why || kind;
  return e;
}

// ---- the Agent Client Protocol driver
export function acpDriver(c) {
  const { ad, spec, t } = c; let rpc = null, sid = null, replay = false, init = null;
  const servers = () => (c.mcp ? [{ name: c.mcp.name, command: c.mcp.command, args: c.mcp.args, env: Object.entries(c.mcp.env).map(([name, value]) => ({ name, value })) }] : []);
  const authed = async (fn) => {
    try { return await fn(); } catch (e) {
      if (!(e instanceof RpcError) || !/auth/i.test(e.message + ' ' + (typeof e.data === 'string' ? e.data : ''))) throw e;
      // a stored sign-in is taken up by naming its method; a method that would open a browser and wait is not one of them
      for (const m of ad.authMethods?.(init) || []) { try { await rpc.request('authenticate', { methodId: m, _meta: { headless: true } }, 12000); return await fn(); } catch {} }
      throw cliError(ad, 'login', e.message);
    }
  };
  return {
    async start(resume) {
      const cleanup = await ad.prepare?.(c); if (cleanup) c.onEnd(cleanup);
      rpc = c.spawn(ad.args(c));
      try { init = await rpc.request('initialize', { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false }, clientInfo: { name: 'witmesh', title: 'WitMesh', version: VERSION } }, t.startMs || 60000); }
      catch (e) { throw e instanceof RpcError ? cliError(ad, null, e.message) : e; }
      const caps = init?.agentCapabilities || {}, meta = ad.sessionMeta?.(c), base = { cwd: spec.cwd, mcpServers: servers(), ...(meta ? { _meta: meta } : {}) };
      let r;
      if (resume) {
        const how = caps.sessionCapabilities?.resume ? 'session/resume' : caps.loadSession ? 'session/load' : null;
        if (!how) throw Object.assign(new Error('no such session'), { noSession: true });
        replay = true; // session/load plays the old conversation back as updates: not part of this turn
        try { r = await authed(() => rpc.request(how, { sessionId: resume, ...base }, t.startMs || 60000)); } catch (e) { if (e instanceof ProviderError) throw e; throw Object.assign(new Error('no such session'), { noSession: true }); } finally { replay = false; }
        sid = resume;
      } else {
        try { r = await authed(() => rpc.request('session/new', base, t.startMs || 60000)); } catch (e) { throw e instanceof RpcError ? cliError(ad, null, e.message + (typeof e.data === 'string' ? ': ' + e.data : '')) : e; }
        sid = r.sessionId;
      }
      try { if (ad.select) await ad.select(rpc, sid, c, r); else if (t.model && t.model !== 'default' && r?.models?.currentModelId !== t.model) await rpc.request('session/set_model', { sessionId: sid, modelId: t.model }, 15000); }
      catch (e) { if (e instanceof RpcError) throw cliError(ad, null, 'model ' + t.model + ': ' + e.message); throw e; }
      return sid;
    },
    async prompt(text) {
      let r;
      try { r = await rpc.request('session/prompt', { sessionId: sid, prompt: [{ type: 'text', text: String(text) }] }); }
      catch (e) { if (e instanceof RpcError) throw cliError(ad, null, [e.message, typeof e.data === 'string' ? e.data : e.data?.message].filter(Boolean).join(': ')); throw e; }
      return { stop: r?.stopReason || 'end_turn' };
    },
    cancel() { if (sid) rpc?.notify('session/cancel', { sessionId: sid }); },
    onNotify(m) {
      if (m.method !== 'session/update' || replay || (m.params?.sessionId && sid && m.params.sessionId !== sid)) return;
      const u = m.params?.update || {};
      if (u.sessionUpdate === 'agent_message_chunk') { if (u.content?.type === 'text' && u.content.text) c.text(u.content.text); }
    },
    async onRequest(m) {
      if (m.method !== 'session/request_permission') throw new RpcError({ code: -32601, message: 'Method not found' }); // no file system, no terminal: the agent has only our tools
      // Only our own tools are approved here (whether a call may really run is decided by WitMesh's permissions, inside
      // the tool endpoint). Anything else is one of the agent's built-in tools: refused.
      const opts = m.params?.options || [], ours = !!ad.ours?.(m.params?.toolCall || {}, c.mcp?.name || SERVER, c.tools || []);
      const pick = opts.find((o) => o.kind === (ours ? 'allow_once' : 'reject_once')) || (ours ? opts.find((o) => o.kind === 'allow_always') : opts.find((o) => o.kind === 'reject_always'));
      if (!ours) c.refused(m.params?.toolCall?.title || m.params?.toolCall?.name || 'tool');
      return pick ? { outcome: { outcome: 'selected', optionId: pick.optionId } } : { outcome: { outcome: 'cancelled' } };
    },
  };
}

/** Ask an ACP agent, outside any turn, whether it is signed in and which models it offers. → { signedIn, models: [{ id, name }], error? } */
export async function acpProbe(ad, { ms = 45000 } = {}) {
  const home = homeOf(ad.id), where = await installed(ad); if (!where) return { signedIn: false, models: [], error: 'missing' };
  const c = { ad, home, system: '', spec: { cwd: home }, t: { startMs: ms }, mcp: null, tools: [] }, cmd = ad.command ? ad.command() : { cmd: where.path, args: [] };
  let rpc = null, cleanup = null; const timer = setTimeout(() => rpc?.kill(), ms);
  try {
    cleanup = await ad.prepare?.(c);
    rpc = startRpc(launch(ad, cmd.cmd, [...cmd.args, ...ad.args(c)], { home }));
    const init = await rpc.request('initialize', { protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: 'witmesh', version: VERSION } }, ms);
    const fresh = () => rpc.request('session/new', { cwd: home, mcpServers: [] }, ms);
    let r = null;
    try { r = await fresh(); } catch (e) {
      for (const m of ad.authMethods?.(init) || []) { try { await rpc.request('authenticate', { methodId: m, _meta: { headless: true } }, 12000); r = await fresh(); break; } catch {} }
      if (!r) return { signedIn: false, models: [], error: String(e.message || e) };
    }
    return { signedIn: true, models: (r?.models?.availableModels || []).map((m) => ({ id: m.modelId, name: m.name || m.modelId })).filter((m) => m.id) };
  } catch (e) { return { signedIn: false, models: [], error: String(e.message || e) }; }
  finally { clearTimeout(timer); rpc?.kill(); try { cleanup?.(); } catch {} }
}

// ---- which of the agent's sessions continues which WitMesh conversation
const sessFile = () => path.join(DATA, 'cli', 'sessions.json');
const sessions = () => { try { return JSON.parse(fs.readFileSync(sessFile(), 'utf8')); } catch { return {}; } };
const remember = (key, v) => { const s = sessions(); if (v) s[key] = v; else delete s[key]; fs.mkdirSync(path.dirname(sessFile()), { recursive: true, mode: 0o700 }); fs.writeFileSync(sessFile(), JSON.stringify(s), { mode: 0o600 }); };

/**
 * One turn through a vendor's command-line agent.
 *  target: { cli, model, idleMs?, startMs? } · tools: [{ name, description, schema }] · onTool(name, input) → { content, isError }
 *  onDelta(text), onText(text) — the answer as it arrives, and each finished piece
 *  priorCount / count() / transcript() — as in claudecode.run: used when the agent's own session does not hold the conversation
 * Resolves to the final text.
 */
export async function run({ conv, prompt, system, tools, target: t, effort, signal, onTool, onDelta, onText, priorCount, count, transcript }) {
  const ad = adapter(t.cli); if (!ad) throw new Error('unknown agent: ' + t.cli);
  if (signal?.aborted) throw abortErr();
  const where = await installed(ad); if (!where) throw cliError(ad, 'missing');
  if (where.version && ad.minVersion && older(where.version, ad.minVersion)) throw cliError(ad, 'old', `found ${where.version}`);
  const listed = tools.map((d) => ({ name: d.name, description: d.description, inputSchema: d.schema })), names = new Set(tools.map((d) => d.name));
  const spec = { cwd: workDir(), effort, persist: true, toolTimeoutMs: 3600000 };
  let seg = null, last = '', inTurn = false, toolsOpen = 0, lastSeen = Date.now(), refused = 0, refusedName = '', nCalls = 0;
  let hub = null, rpc = null, driver = null; const ends = [];
  const flush = (final) => { if (seg == null && final == null) return; const text = final ?? seg; seg = null; if (!String(text).trim()) return; last = text; onText?.(text); };
  let chain = Promise.resolve(); // one tool at a time: each may ask the person and change the device
  const c = {
    ad, spec, t, home: homeOf(ad.id), bin: where.path, mcp: null, tools: [],
    system: ad.system ? ad.system(system || '', SERVER) : system || '',
    onEnd: (f) => ends.push(f),
    spawn(args, extraEnv) {
      const cmd = ad.command ? ad.command() : { cmd: c.bin, args: [] };
      rpc = startRpc(launch(ad, cmd.cmd, [...cmd.args, ...args], { home: c.home, cwd: spec.cwd, env: cleanEnv(ad, c.home, { ...extraEnv, ...t.env }), socket: c.mcp?.env?.WITMESH_MCP_SOCK }), { onNotify: (m) => driver.onNotify(m), onRequest: (m) => driver.onRequest(m), onActivity: () => { lastSeen = Date.now(); } });
      return rpc;
    },
    text(delta) { if (!inTurn) return; if (seg == null) seg = ''; seg += delta; onDelta?.(delta); },
    message(text) { if (inTurn) flush(text); },
    thinking() {}, usage() {}, context() {},
    refused(name) { refused++; refusedName = String(name || 'tool').slice(0, 80); },
  };
  const callTool = (name, args) => {
    if (!inTurn || signal?.aborted) return { isError: true, content: [{ type: 'text', text: 'No turn is running: this call was not carried out.' }] };
    if (!names.has(name)) return { isError: true, content: [{ type: 'text', text: `Error: there is no tool "${name}"` }] };
    const p = chain.then(async () => { nCalls++; flush(); toolsOpen++; try { return await onTool(name, args); } finally { toolsOpen--; lastSeen = Date.now(); } });
    chain = p.catch(() => {}); return p;
  };
  const tail = () => String(rpc?.stderr() || '').trim().split('\n').filter(Boolean).slice(-3).join(' ').slice(-400);
  const crashed = (x) => { const tl = tail(), auto = ad.errorOf?.(tl) || (RX.find(([, re]) => re.test(tl)) || [])[0]; return cliError(ad, auto || (/ENOENT|not found/i.test(tl) ? 'missing' : 'crash'), tl || `exit ${x?.code ?? x?.signal ?? ''}`); };
  const close = () => { try { hub?.close(); } catch {} try { rpc?.kill(); } catch {} for (const f of ends.splice(0)) { try { f(); } catch {} } };
  // a promise of the driver, cut short when the process ends, the turn is stopped, or the agent hangs
  const watch = (p, hangMs) => new Promise((res, rej) => {
    let timer = null; const done = (f, v) => { clearInterval(timer); signal?.removeEventListener('abort', onAbort); f(v); };
    const onAbort = () => { try { driver?.cancel(); } catch {} setTimeout(() => done(rej, abortErr()), 600); }; // asked to stop, then made to (close() below)
    if (signal?.aborted) return rej(abortErr()); signal?.addEventListener('abort', onAbort, { once: true });
    if (hangMs) timer = setInterval(() => { if (!toolsOpen && Date.now() - lastSeen > hangMs) done(rej, cliError(ad, 'hang', `no sign of life for ${Math.round(hangMs / 1000)} s`)); }, Math.min(1000, Math.max(50, hangMs / 4)));
    rpc?.exited.then((x) => done(rej, crashed(x)));
    Promise.resolve(p).then((v) => done(res, v), (e) => done(rej, e?.name === 'ExitError' || e?.name === 'TimeoutError' ? crashed() : e));
  });
  const key = conv + ':' + ad.id, known = sessions()[key];
  const go = async (resume) => {
    hub = await mcp.open({ name: SERVER, dir: sockDir(), list: () => listed, call: callTool });
    c.mcp = hub.server; c.tools = listed.map((x) => x.name);
    driver = (ad.driver || acpDriver)(c);
    const starting = driver.start(resume ? known.id : undefined);
    const sid = await watch(starting);
    inTurn = true; lastSeen = Date.now();
    const r = await watch(driver.prompt((resume ? '' : earlier(transcript?.() || [])) + prompt), t.idleMs || 300000);
    const bad = ad.textError?.(seg ?? last); // an agent that reports its own failure as if it were an answer
    flush();
    // an agent that stops with no answer after one of its built-in tools was refused: said as what it is, and the next model is tried
    if (refused && !nCalls && !String(last || '').trim()) throw new ProviderError(`the model stopped without an answer after WitMesh refused a tool it does not allow (${refusedName})`, { kind: 'empty', provider: ad.name });
    if (r.stop === 'cancelled' || signal?.aborted) throw abortErr();
    if (bad) throw cliError(ad, null, bad);
    if (r.stop === 'refusal') throw new ProviderError('the model refused to answer', { kind: 'bad_request', provider: ad.name });
    if (!String(last).trim()) throw new ProviderError('the model answered with nothing', { kind: 'empty', provider: ad.name });
    remember(key, { id: sid, upto: count?.() ?? 0 });
    return last;
  };
  try {
    if (known && known.upto === priorCount) {
      try { return await go(true); }
      catch (e) { if (!e.noSession) throw e; close(); hub = rpc = driver = null; inTurn = false; } // the agent no longer has that session
    }
    return await go(false);
  } catch (e) {
    if (e?.name === 'AbortError' || signal?.aborted) throw abortErr();
    throw e;
  } finally { inTurn = false; close(); }
}
export const _test = { cliError, RX, sessions };
