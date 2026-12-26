// Working through the user's Claude account, by way of the official Claude Code that is installed on this computer.
//
// The rules this file keeps (Anthropic's "Legal and compliance" page for Claude Code):
//  - Claude Code is run exactly as Anthropic publishes it. Nothing in it is changed, and none of its sign-in methods is
//    removed, disabled or narrowed: no --bare, no setting sources switched off, no credentials put in its environment.
//  - WitMesh shows no sign-in to a Claude account. The person signs in inside Claude Code itself (Anthropic's own flow).
//  - WitMesh never reads, stores or passes on the sign-in details. The only thing it learns is the yes/no that
//    `claude auth status` reports. It does not open Claude Code's files.
//  - The usage is the person's own, under their own agreement with Anthropic. Nothing is resold or shared: this
//    connection, like an API key, is per device and is never used through another person's account.
//
// How a turn runs: `claude -p` is started with its built-in tools off and one MCP server — this process, on loopback,
// for this run only. Claude asks for WitMesh's tools through it, so every action still goes through WitMesh's
// permissions and approvals, exactly as with an API key.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { DATA, VERSION, WIN, uid } from './store.mjs';

export const ID = 'claude-code';
export const MODELS = ['default', 'fable', 'opus', 'sonnet', 'haiku'];
const MCP = 'witmesh';
const dir = () => { const d = path.join(DATA, 'claude-code'); fs.mkdirSync(d, { recursive: true, mode: 0o700 }); return d; };

const HINT = {
  missing: { he: 'Claude Code לא מותקן במחשב הזה. מתקינים אותו מהאתר הרשמי של Anthropic, ואז מתחברים בתוכו לחשבון Claude.', en: 'Claude Code is not installed on this computer. Install it from Anthropic\'s official site, then sign in to your Claude account inside it.' },
  signin: { he: 'Claude Code לא מחובר לחשבון. פותחים את Claude Code ומתחברים שם (הפקודה ‎/login), ואז מנסים שוב.', en: 'Claude Code is not signed in. Open Claude Code and sign in there (the /login command), then try again.' },
  limit: { he: 'הגעת למגבלת השימוש של חשבון ה-Claude שלך. אפשר לנסות שוב מאוחר יותר.', en: 'Your Claude account reached its usage limit. Try again later.' },
  failed: { he: 'Claude Code לא השלים את הבקשה.', en: 'Claude Code did not complete the request.' },
};
const problem = (kind, message = '') => Object.assign(new Error(message || HINT[kind].en), { hint: HINT[kind], why: kind });

/** Where the official `claude` is on this computer ('' when it is not installed). Looked up, never bundled. */
export function find() {
  if (process.env.WITMESH_CLAUDE_BIN) return process.env.WITMESH_CLAUDE_BIN; // tests
  const home = os.homedir(), exts = WIN ? ['.exe', '.cmd', '.bat'] : [''];
  const dirs = [...(process.env.PATH || '').split(path.delimiter), path.join(home, '.local', 'bin'), path.join(home, '.claude', 'local'),
    ...(WIN ? [path.join(process.env.APPDATA || '', 'npm'), path.join(process.env.LOCALAPPDATA || '', 'Programs', 'claude')] : ['/usr/local/bin', '/opt/homebrew/bin', path.join(home, '.npm-global', 'bin')])];
  for (const d of dirs) for (const x of exts) { if (!d) continue; const f = path.join(d, 'claude' + x); try { if (fs.statSync(f).isFile()) return f; } catch {} }
  return '';
}

// Start Claude Code. A .cmd shim (npm on Windows) needs cmd.exe; the arguments here are flags, ids and our own file paths.
function start(bin, args, opts = {}) {
  const o = { windowsHide: true, ...opts };
  if (/\.m?js$/i.test(bin)) return spawn(process.execPath, [bin, ...args], o); // the test stand-in
  if (WIN && /\.(cmd|bat)$/i.test(bin)) return spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', '"' + [bin, ...args].map((a) => `"${String(a).replace(/"/g, '""')}"`).join(' ') + '"'], { ...o, windowsVerbatimArguments: true });
  return spawn(bin, args, o);
}
function once(bin, args, { timeout = 20000 } = {}) {
  return new Promise((done) => {
    let out = '', c; try { c = start(bin, args, { stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return done({ code: -1, out: '' }); }
    const t = setTimeout(() => { try { c.kill(); } catch {} }, timeout);
    c.stdout.on('data', (d) => { if (out.length < 100000) out += d; });
    c.on('error', () => { clearTimeout(t); done({ code: -1, out }); }); c.on('close', (code) => { clearTimeout(t); done({ code, out }); });
  });
}

/** Is Claude Code here, and does it say it is signed in? Only the yes/no is taken from its answer. */
export async function status() {
  const bin = find(); if (!bin) return { installed: false, signedIn: false, version: '' };
  const [v, a] = await Promise.all([once(bin, ['--version']), once(bin, ['auth', 'status', '--json'])]);
  let signedIn = false; try { signedIn = JSON.parse(a.out).loggedIn === true; } catch {}
  return { installed: v.code === 0 || a.code === 0, signedIn, version: (v.out.match(/\d+\.\d+\.\d+/) || [''])[0] };
}

/** Opens Claude Code's own sign-in in a terminal window. The sign-in is Claude Code's; WitMesh sees none of it. */
export function openSignIn() {
  const bin = find(); if (!bin) throw problem('missing');
  const tries = WIN ? [['cmd.exe', ['/c', 'start', 'Claude Code', 'cmd', '/k', bin, 'auth', 'login']]]
    : [['x-terminal-emulator', ['-e', bin, 'auth', 'login']], ['gnome-terminal', ['--', bin, 'auth', 'login']], ['konsole', ['-e', bin, 'auth', 'login']], ['xfce4-terminal', ['-x', bin, 'auth', 'login']], ['xterm', ['-e', bin, 'auth', 'login']]];
  for (const [cmd, args] of tries) {
    if (!WIN && !(process.env.PATH || '').split(path.delimiter).some((d) => { try { return fs.statSync(path.join(d, cmd)).isFile(); } catch { return false; } })) continue;
    try { const c = spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: false }); c.on('error', () => {}); c.unref(); return { opened: true }; } catch {}
  }
  return { opened: false };
}

// ---- which Claude Code session continues which WitMesh conversation ---------------------------------------------------------
const sessFile = () => path.join(dir(), 'sessions.json');
const sessions = () => { try { return JSON.parse(fs.readFileSync(sessFile(), 'utf8')); } catch { return {}; } };
const remember = (conv, v) => { const s = sessions(); if (v) s[conv] = v; else delete s[conv]; fs.writeFileSync(sessFile(), JSON.stringify(s), { mode: 0o600 }); };

// What was said before, for a session that does not have it (a new session, or turns that ran on another provider).
export function earlier(messages) {
  const lines = [];
  for (const m of messages) for (const p of m.content || []) {
    if (m.role === 'user' && p.text) lines.push('User: ' + p.text);
    else if (m.role === 'assistant' && p.type === 'text' && p.text) lines.push('Assistant: ' + p.text);
    else if (m.role === 'assistant' && p.type === 'tool_use') lines.push(`Assistant used the tool ${p.name}: ${JSON.stringify(p.input).slice(0, 300)}`);
    else if (m.role === 'tool' && p.text) lines.push(`Result of ${m.name}: ${p.text.slice(0, 800)}`);
  }
  let s = lines.join('\n'); if (s.length > 60000) s = '[…]\n' + s.slice(-60000);
  return s ? `<earlier_in_this_conversation>\n${s}\n</earlier_in_this_conversation>\n\n` : '';
}

// ---- the MCP door: this run's tools, on loopback, behind this run's secret -------------------------------------------------
function mcpServer({ tools, onTool, secret }) {
  const answer = async (m) => {
    if (!m || typeof m !== 'object' || m.jsonrpc !== '2.0') return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'invalid request' } };
    if (m.id === undefined) return null; // a notification
    const ok = (result) => ({ jsonrpc: '2.0', id: m.id, result });
    if (m.method === 'initialize') return ok({ protocolVersion: m.params?.protocolVersion || '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'witmesh', version: VERSION } });
    if (m.method === 'ping') return ok({});
    if (m.method === 'tools/list') return ok({ tools: tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.schema })) });
    if (m.method === 'tools/call') {
      const name = String(m.params?.name || '');
      if (!tools.some((t) => t.name === name)) return ok({ content: [{ type: 'text', text: `Error: there is no tool "${name}"` }], isError: true });
      const out = await onTool(name, m.params?.arguments ?? {});
      return ok({ content: out.content, isError: !!out.isError });
    }
    return { jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'method not found' } };
  };
  const srv = http.createServer((req, res) => {
    const send = (code, body) => { res.writeHead(code, body ? { 'content-type': 'application/json' } : {}); res.end(body ? JSON.stringify(body) : undefined); };
    const given = Buffer.from(String(req.headers.authorization || '')), want = Buffer.from('Bearer ' + secret);
    if (!/^127\.0\.0\.1:\d+$/.test(req.headers.host || '') || req.headers.origin || given.length !== want.length || !crypto.timingSafeEqual(given, want)) return send(403, { error: 'forbidden' });
    if (req.method === 'DELETE') return send(200, {});
    if (req.method !== 'POST') return send(405, { error: 'POST only' });
    let raw = ''; req.on('data', (d) => { raw += d; if (raw.length > 8e6) req.destroy(); });
    req.on('end', async () => {
      let m; try { m = JSON.parse(raw); } catch { return send(400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } }); }
      try {
        const out = Array.isArray(m) ? (await Promise.all(m.map(answer))).filter(Boolean) : await answer(m);
        if (!out || (Array.isArray(out) && !out.length)) return send(202);
        send(200, out);
      } catch (e) { send(500, { jsonrpc: '2.0', id: m?.id ?? null, error: { code: -32603, message: 'internal error' } }); }
    });
  });
  return new Promise((done, bad) => { srv.once('error', bad); srv.listen(0, '127.0.0.1', () => done(srv)); });
}

/**
 * One turn through Claude Code.
 *  tools: [{ name, description, schema }] — WitMesh's tools this device offers now
 *  onTool(name, input) → { content, isError } — runs the tool through WitMesh's permissions
 *  onDelta(text), onText(text) — the answer as it arrives, and each finished piece
 *  priorCount / count() — how long the WitMesh transcript was before this message / is now
 *  transcript() — the earlier messages, used only when Claude Code's session does not hold them
 * Resolves to the final text.
 */
export async function run({ conv, prompt, system, tools, model, signal, onTool, onDelta, onText, priorCount, count, transcript }) {
  const bin = find(); if (!bin) throw problem('missing');
  const d = dir(), tag = uid(6), cfg = path.join(d, `run-${tag}.mcp.json`), sys = path.join(d, `run-${tag}.system.txt`);
  const secret = crypto.randomBytes(24).toString('hex');
  const srv = await mcpServer({ tools, onTool, secret });
  try {
    fs.writeFileSync(cfg, JSON.stringify({ mcpServers: { [MCP]: { type: 'http', url: `http://127.0.0.1:${srv.address().port}/mcp`, headers: { Authorization: 'Bearer ' + secret } } } }), { mode: 0o600 });
    fs.writeFileSync(sys, system, { mode: 0o600 });
    const known = sessions()[conv], go = (resume) => turn({ bin, cfg, sys, model, signal, onDelta, onText, cwd: d,
      session: resume ? ['--resume', known.id] : ['--session-id', (fresh = crypto.randomUUID())], input: (resume ? '' : earlier(transcript())) + prompt });
    let fresh = '', final;
    if (known && known.upto === priorCount) {
      try { final = await go(true); fresh = known.id; }
      catch (e) { if (!e.noSession) throw e; final = await go(false); } // Claude Code no longer has that session
    } else final = await go(false);
    remember(conv, { id: fresh, upto: count() });
    return final;
  } finally {
    srv.close(); srv.closeAllConnections?.();
    for (const f of [cfg, sys]) try { fs.unlinkSync(f); } catch {}
  }
}

/**
 * A turn of text only: no tools of any kind, nothing of WitMesh attached. `session` (a UUID) keeps the conversation
 * inside Claude Code, so a later call with resume: true goes on from it. Used by the screen-control tool's model.
 */
export async function text({ system, prompt, model, session, resume = false, signal }) {
  const bin = find(); if (!bin) throw problem('missing');
  const d = dir(), sys = path.join(d, 'sys-' + crypto.randomBytes(6).toString('hex') + '.txt'), cfg = path.join(d, 'none.json');
  fs.writeFileSync(sys, system, { mode: 0o600 }); fs.writeFileSync(cfg, '{"mcpServers":{}}', { mode: 0o600 });
  try {
    return await new Promise((done, bad) => {
      const args = ['-p', '--output-format', 'json', '--tools', '', '--mcp-config', cfg, '--strict-mcp-config', '--system-prompt-file', sys, ...(resume ? ['--resume', session] : ['--session-id', session]), ...(model && model !== 'default' ? ['--model', model] : [])];
      let c; try { c = start(bin, args, { cwd: d, stdio: ['pipe', 'pipe', 'pipe'] }); } catch (e) { return bad(problem('missing', e.message)); }
      let out = '', err = '', ended = false;
      const stop = () => { try { if (WIN && c.pid) spawn('taskkill', ['/pid', String(c.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => {}); else c.kill(); } catch {} };
      signal?.addEventListener('abort', stop, { once: true });
      c.stdout.on('data', (x) => { out += x; }); c.stderr.on('data', (x) => { if (err.length < 4000) err += x; });
      c.on('error', (e) => { if (!ended) { ended = true; bad(problem('missing', e.message)); } });
      c.on('close', (code) => {
        if (ended) return; ended = true; signal?.removeEventListener('abort', stop);
        if (signal?.aborted) return bad(Object.assign(new Error('stopped'), { name: 'AbortError' }));
        let r = null; try { r = JSON.parse(out.trim().split('\n').pop()); } catch {}
        if (r && !r.is_error && typeof r.result === 'string') return done(r.result);
        const words = String(r?.result || '') + '\n' + err;
        if (/not logged in|\/login|please log in|authentication_error|oauth|unauthorized/i.test(words)) return bad(problem('signin'));
        if (/usage limit|rate limit|limit reached|quota/i.test(words)) return bad(problem('limit', String(r?.result || '').slice(0, 300)));
        bad(problem('failed', (String(r?.result || '') || err || `exit ${code}`).trim().slice(0, 300)));
      });
      c.stdin.on('error', () => {}); c.stdin.end(prompt);
    });
  } finally { try { fs.unlinkSync(sys); } catch {} }
}

function turn({ bin, cfg, sys, model, session, input, signal, onDelta, onText, cwd }) {
  return new Promise((done, bad) => {
    if (signal?.aborted) return bad(Object.assign(new Error('stopped'), { name: 'AbortError' }));
    const args = ['-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
      '--tools', '',                              // none of Claude Code's own tools: WitMesh's tools only, behind its permissions
      '--mcp-config', cfg, '--strict-mcp-config', '--allowedTools', 'mcp__' + MCP,
      '--system-prompt-file', sys, ...session, ...(model && model !== 'default' ? ['--model', model] : [])];
    let c; try { c = start(bin, args, { cwd, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, MCP_TOOL_TIMEOUT: '3600000' } }); } catch (e) { return bad(problem('missing', e.message)); }
    let buf = '', err = '', result = null, said = '', ended = false;
    const stop = () => { try { if (WIN && c.pid) spawn('taskkill', ['/pid', String(c.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => {}); else c.kill(); } catch {} };
    signal?.addEventListener('abort', stop, { once: true });
    const line = (l) => {
      let e; try { e = JSON.parse(l); } catch { return; }
      if (e.type === 'stream_event' && e.event?.type === 'content_block_delta' && e.event.delta?.type === 'text_delta') onDelta?.(e.event.delta.text);
      else if (e.type === 'assistant') { const t = (e.message?.content || []).filter((p) => p.type === 'text' && p.text).map((p) => p.text).join('\n'); if (t) { said = t; onText?.(t); } }
      else if (e.type === 'result') result = e;
    };
    c.stdout.on('data', (dta) => { buf += dta; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (l) line(l); } });
    c.stderr.on('data', (dta) => { if (err.length < 8000) err += dta; });
    c.on('error', (e) => { if (!ended) { ended = true; bad(problem('missing', e.message)); } });
    c.on('close', (code) => {
      if (ended) return; ended = true; signal?.removeEventListener('abort', stop);
      if (buf.trim()) line(buf.trim());
      if (signal?.aborted) return bad(Object.assign(new Error('stopped'), { name: 'AbortError' }));
      const words = String(result?.result || '') + '\n' + err;
      if (result && !result.is_error && result.subtype === 'success') return done(said || String(result.result || ''));
      if (/no conversation found|session .*not found|no session/i.test(words)) return bad(Object.assign(new Error('no session'), { noSession: true }));
      if (/not logged in|\/login|please log in|authentication_error|oauth|invalid api key|unauthorized/i.test(words)) return bad(problem('signin'));
      if (/usage limit|rate limit|limit reached|quota/i.test(words)) return bad(problem('limit', String(result?.result || '').slice(0, 300)));
      bad(problem('failed', (String(result?.result || '') || err || `exit ${code}`).trim().slice(0, 300)));
    });
    c.stdin.on('error', () => {}); c.stdin.end(input);
  });
}
