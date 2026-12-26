// (WitBox's server/engine/cli/codex.mjs. The program is the one the person installed; the sign-in is Codex's own, in a
// terminal window: WitMesh shows no sign-in and never opens Codex's credential files.)
// Codex CLI (OpenAI; a ChatGPT Plus/Pro subscription). It is driven through its own app-server protocol — JSON-RPC
// over stdio, started with `codex app-server` — which is what OpenAI's own editor integrations use: threads, turns,
// streamed items, sign-in with a device code, the model list. (Codex has no ACP mode of its own; the ACP adapters for
// it are separate programs that wrap this same protocol.) Verified against codex-cli 0.163.0.
import fs from 'node:fs';
import path from 'node:path';
import { start as startRpc, RpcError } from './rpc.mjs';
import { installed, homeOf, launch, exec } from './common.mjs';
import { cliError } from '../acp.mjs';
import { VERSION } from '../../store.mjs';

// Every tool of Codex itself is switched off: shell, patching, images, sub-agents, web search, apps, plugins, skills…
// What is left to the model is our MCP server (and Codex's three inert MCP-resource helpers).
// One thing of Codex stays on: its tool host (code_mode_host, the program codex-code-mode-host next to codex). The
// newer models call every tool through it, ours included: without it they answer "the tool host is disabled" and a
// bot can do nothing. It runs inside the same box as Codex itself (sandbox.mjs) and reaches our tools only.
const OFF = ['shell_tool', 'unified_exec', 'view_image', 'multi_agent', 'multi_agent_v2', 'goals', 'apps', 'plugins', 'remote_plugin', 'tool_suggest', 'sleep_tool', 'memories', 'image_generation', 'browser_use', 'browser_use_external', 'computer_use', 'in_app_browser', 'skill_search', 'hooks', 'workspace_dependencies', 'realtime_conversation'];
const ARGS = ['app-server', ...OFF.flatMap((f) => ['--disable', f]), '-c', 'web_search="disabled"', '-c', 'skills.bundled.enabled=false', '-c', 'analytics.enabled=false', '-c', 'check_for_update_on_startup=false'];
const INFO = { clientInfo: { name: 'witmesh', title: 'WitMesh', version: VERSION }, capabilities: { experimentalApi: true } };
const usageOf = (u) => (u ? { in: Math.max(0, (u.inputTokens || 0) - (u.cachedInputTokens || 0)), out: u.outputTokens || 0, cacheRead: u.cachedInputTokens || 0, cacheWrite: u.cacheWriteInputTokens || 0 } : null);
const WHY = { usageLimitExceeded: 'rate', rateLimitExceeded: 'rate', sessionBudgetExceeded: 'rate', serverOverloaded: 'down', unauthorized: 'login' };
function turnError(ad, err) {
  const info = err?.codexErrorInfo, key = typeof info === 'string' ? info : Object.keys(info || {})[0], status = typeof info === 'object' && info ? Object.values(info)[0]?.httpStatusCode : 0;
  const text = [err?.message, err?.additionalDetails].filter(Boolean).join(' — ');
  const why = WHY[key] || (status === 401 ? 'login' : status === 402 || status === 403 ? 'plan' : status === 429 ? 'rate' : status === 503 || status === 529 ? 'down' : null);
  if (key === 'contextWindowExceeded') return cliError(ad, null, 'context window exceeded: ' + text);
  return cliError(ad, why, text + (status && !/\b\d{3}\b/.test(text) ? ` (HTTP ${status})` : ''));
}

function driver(c) {
  const { ad, spec, t } = c; let rpc = null, tid = null, turnId = null, waiting = null, lastErr = null, began = false;
  const settle = (v) => { const w = waiting; waiting = null; turnId = null; w?.(v); };
  const thread = () => ({
    cwd: spec.cwd || process.cwd(), baseInstructions: c.system, approvalPolicy: 'never', sandbox: 'read-only',
    ...(t.model && t.model !== 'default' ? { model: t.model } : {}),
    config: { mcp_servers: { [c.mcp.name]: { command: c.mcp.command, args: c.mcp.args, env: c.mcp.env, default_tools_approval_mode: 'approve', startup_timeout_sec: 30, tool_timeout_sec: Math.round((spec.toolTimeoutMs || 1800000) / 1000) } } },
  });
  return {
    async start(resume) {
      rpc = c.spawn([...ARGS, ...(t.extraArgs || [])]);
      try {
        await rpc.request('initialize', INFO, t.startMs || 60000); rpc.notify('initialized');
        const acc = await rpc.request('account/read', { refreshToken: false }, 30000);
        if (!acc.account && acc.requiresOpenaiAuth) throw cliError(ad, 'login', 'no account is signed in');
        if (resume) { try { await rpc.request('thread/resume', { threadId: resume, ...thread() }, 60000); } catch (e) { if (e instanceof RpcError) throw new Error('no such session'); throw e; } tid = resume; }
        else tid = (await rpc.request('thread/start', { ...thread(), ephemeral: spec.persist === false }, 60000)).thread.id;
      } catch (e) { if (e instanceof RpcError) throw cliError(ad, null, e.message); throw e; }
      return tid;
    },
    async prompt(text) {
      lastErr = null; began = false;
      const done = new Promise((res) => { waiting = res; });
      try { turnId = (await rpc.request('turn/start', { threadId: tid, input: [{ type: 'text', text: String(text) }], ...(spec.effort ? { effort: spec.effort } : {}) }, 60000)).turn?.id || null; }
      catch (e) { waiting = null; if (e instanceof RpcError) throw cliError(ad, null, e.message); throw e; }
      const turn = await done;
      if (turn.status === 'failed') throw turnError(ad, turn.error || lastErr);
      return { stop: turn.status === 'interrupted' ? 'cancelled' : 'end_turn' };
    },
    cancel() { if (tid && turnId) rpc?.request('turn/interrupt', { threadId: tid, turnId }, 5000).catch(() => {}); },
    onNotify(m) {
      const p = m.params || {}; if (p.threadId && tid && p.threadId !== tid) return;
      if (m.method === 'item/started' && p.item?.type !== 'userMessage') began = true; // usage reported before the model worked in this turn belongs to an earlier one
      if (m.method === 'item/agentMessage/delta') c.text(p.delta || '');
      else if (m.method === 'item/completed' && p.item?.type === 'agentMessage') c.message(p.item.text || '');
      else if (m.method === 'item/started' && p.item?.type === 'reasoning' || /^item\/reasoning\//.test(m.method)) c.thinking();
      else if (m.method === 'thread/tokenUsage/updated') { if (began) c.usage(usageOf(p.tokenUsage?.last)); }
      else if (m.method === 'error' && !p.willRetry) lastErr = p.error;
      else if (m.method === 'turn/completed' && waiting) settle(p.turn || { status: 'completed' });
    },
    // Codex asks before it runs a command, changes a file or widens its permissions. None of that is ours: refused.
    async onRequest(m) {
      c.refused(m.method);
      if (/requestApproval$/.test(m.method)) return { decision: 'decline' };
      if (m.method === 'execCommandApproval' || m.method === 'applyPatchApproval') return { decision: 'denied' };
      if (m.method === 'mcpServer/elicitation/request') return { action: 'decline' };
      if (m.method === 'item/tool/requestUserInput') return { answers: {} };
      throw new RpcError({ code: -32601, message: 'Method not found' });
    },
  };
}

// A short conversation with the app-server outside any bot turn (sign-in state, models, sign-out).
async function ask(ad, fn, { keep = false } = {}) {
  const where = await installed(ad); if (!where) throw cliError(ad, 'missing');
  const home = homeOf(ad.id), notes = [];
  const rpc = startRpc(launch(ad, where.path, ARGS, { home }), { onNotify: (m) => notes.forEach((f) => f(m)), onRequest: async () => ({}) });
  try { await rpc.request('initialize', INFO, 30000); rpc.notify('initialized'); const r = await fn(rpc, (f) => notes.push(f)); if (keep) return { rpc, r }; return r; }
  catch (e) { rpc.kill(); throw e; }
  finally { if (!keep) rpc.kill(); }
}

export default {
  id: 'codex',
  name: 'Codex CLI', vendor: 'ChatGPT', bin: 'codex', minVersion: '0.163.0', driver,
  install: { command: 'npm install -g @openai/codex', win: 'powershell -ExecutionPolicy ByPass -c "irm https://chatgpt.com/codex/install.ps1 | iex"', url: 'https://developers.openai.com/codex/cli' },
  places: (h) => [path.join(process.env.LOCALAPPDATA || '', 'Programs', 'OpenAI', 'Codex', 'bin'), path.join(h, '.codex', 'packages', 'standalone', 'current', 'bin')],
  signIn: () => ['login'], signOut: () => ['logout'],
  env: (home) => { const d = path.join(home, '.codex'); fs.mkdirSync(d, { recursive: true, mode: 0o700 }); return { CODEX_HOME: d }; }, // Codex refuses a home that does not exist
  caps: { usage: true, thinking: true, images: true, warm: true },
  // Codex tells its model that the workspace is read-only (its own sandbox, which is what we want: its own file tools are
  // off). Without a word about it some models answer "the workspace is read-only" instead of working with our tools.
  system: (s, server) => s + `\n\n# Where your work happens\nThe sandbox you run in is read-only and empty on purpose, and it is not where you work. Everything on this device is done with the tools of the MCP server "${server}" (files, commands, programs, the browser, memory, scheduled tasks). So never answer that the workspace is read-only or that something could not be saved or run: use those tools.`,
  // the model sees the tools as the group mcp__bot with the tool's name — what the prompt already calls them: no note needed
  curated: [{ id: 'gpt-6.2-sol', name: 'GPT-6.2-Sol', efforts: ['low', 'medium', 'high', 'xhigh', 'max'] }, { id: 'gpt-6.1-sol', name: 'GPT-6.1-Sol', efforts: ['low', 'medium', 'high', 'xhigh', 'max'] }, { id: 'gpt-6-astra', name: 'GPT-6-Astra', efforts: ['low', 'medium', 'high', 'xhigh', 'max'] }],
  // Whether somebody is signed in is asked of Codex's own command (`codex login status`, exit 0 = yes). The app-server's
  // account methods are not used for signing in or out: OpenAI keeps those for its own clients.
  async status() { const w = await installed(this), r = await exec(this, w.path, ['login', 'status'], { home: homeOf(this.id), timeout: 30000 }); return { signedIn: r.code === 0 && !/not logged in/i.test(r.out + r.err), email: '', plan: '' }; },
  async listModels() {
    const r = await ask(this, (rpc) => rpc.request('model/list', {}, 30000));
    return (r.data || []).filter((m) => !m.hidden).map((m) => ({ id: m.id, name: m.displayName || m.id, efforts: (m.supportedReasoningEfforts || []).map((e) => e.reasoningEffort).filter((e) => ['low', 'medium', 'high', 'xhigh', 'max'].includes(e)), images: (m.inputModalities || ['image']).includes('image'), isDefault: !!m.isDefault, desc: String(m.description || '').slice(0, 200) }));
  },
  async logout() { const w = await installed(this); await exec(this, w.path, ['logout'], { home: homeOf(this.id), timeout: 30000 }); },
  // The account's limits, as Codex itself reports them (what its own /status shows): a 5-hour window and a weekly one.
  async quota() {
    const r = await ask(this, (rpc) => rpc.request('account/rateLimits/read', undefined, 30000)), l = r?.rateLimits || {};
    const win = (w) => (w && typeof w.usedPercent === 'number' ? { minutes: Number(w.windowDurationMins) || 0, used: w.usedPercent, resetsAt: w.resetsAt ? Number(w.resetsAt) * 1000 : null } : null);
    return { plan: String(l.planType || ''), windows: [win(l.primary), win(l.secondary)].filter(Boolean) };
  },
};
