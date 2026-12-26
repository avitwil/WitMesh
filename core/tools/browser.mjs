// The agent's browser: a browser that is already installed on the computer, started with a profile of its own (the
// user's own profile, cookies and saved passwords are never opened). Two ways to drive it, one small interface:
//   · Chrome / Edge / Chromium / Brave — the DevTools protocol.
//   · Firefox — WebDriver BiDi.
// Both come down to "go to an address" and "run a script in the page"; reading, clicking and typing are scripts.
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { DATA, WIN } from '../store.mjs';
import * as android from '../android.mjs';
import { which } from '../platform.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((res, rej) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); s.on('error', rej); });

export function findBrowser() {
  if (process.env.WITMESH_BROWSER) return { kind: /firefox/i.test(process.env.WITMESH_BROWSER) ? 'firefox' : 'chrome', exe: process.env.WITMESH_BROWSER };
  if (WIN) {
    const pf = [process.env['ProgramFiles'], process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA].filter(Boolean);
    for (const [kind, rel] of [['chrome', 'Google\\Chrome\\Application\\chrome.exe'], ['chrome', 'Microsoft\\Edge\\Application\\msedge.exe'], ['chrome', 'BraveSoftware\\Brave-Browser\\Application\\brave.exe'], ['firefox', 'Mozilla Firefox\\firefox.exe']])
      for (const base of pf) { const exe = path.join(base, rel); if (fs.existsSync(exe)) return { kind, exe }; }
    return null;
  }
  for (const [kind, name] of [['chrome', 'google-chrome'], ['chrome', 'google-chrome-stable'], ['chrome', 'chromium'], ['chrome', 'chromium-browser'], ['chrome', 'microsoft-edge'], ['chrome', 'brave-browser'], ['firefox', 'firefox'], ['firefox', 'firefox-esr']]) { const exe = which(name); if (exe) return { kind, exe }; }
  return null;
}

// One JSON-over-WebSocket channel with numbered requests (both protocols are that).
function channel(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url), waiting = new Map(); let n = 0;
    ws.onerror = () => reject(new Error('the browser did not accept the connection'));
    ws.onclose = () => { for (const w of waiting.values()) w.rej(new Error('the browser closed')); waiting.clear(); };
    ws.onmessage = (ev) => { let m; try { m = JSON.parse(ev.data); } catch { return; } const w = waiting.get(m.id); if (!w) return; waiting.delete(m.id);
      if (m.error || m.type === 'error') w.rej(new Error(m.error?.message || m.message || String(m.error))); else w.res(m.result); };
    ws.onopen = () => resolve({ send: (method, params = {}, extra = {}) => new Promise((res, rej) => { const id = ++n; waiting.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params, ...extra })); setTimeout(() => { if (waiting.delete(id)) rej(new Error(method + ': no answer from the browser')); }, 45000).unref?.(); }), close: () => { try { ws.close(); } catch {} }, alive: () => ws.readyState === 1 });
  });
}

let session = null; // { kind, proc, eval(expr), goto(url), close() }
async function start() {
  const b = findBrowser(); if (!b) throw new Error('no supported browser is installed on this computer (Chrome, Edge, Chromium, Brave or Firefox)');
  const profile = path.join(DATA, 'browser', b.kind); fs.mkdirSync(profile, { recursive: true });
  const port = await freePort(), headless = !!process.env.WITMESH_BROWSER_HEADLESS;
  if (b.kind === 'chrome') {
    const proc = spawn(b.exe, [`--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', ...(headless ? ['--headless=new'] : []), 'about:blank'], { stdio: 'ignore', detached: !WIN });
    let target = null;
    for (let i = 0; i < 60 && !target; i++) { await sleep(250); try { target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === 'page'); } catch {} }
    if (!target) { proc.kill(); throw new Error('the browser did not start'); }
    const ch = await channel(target.webSocketDebuggerUrl); await ch.send('Page.enable');
    return { kind: 'chrome', proc, ch,
      goto: async (url) => { await ch.send('Page.navigate', { url }); for (let i = 0; i < 80; i++) { await sleep(250); const r = await ch.send('Runtime.evaluate', { expression: 'document.readyState', returnByValue: true }).catch(() => null); if (r?.result?.value === 'complete') break; } },
      eval: async (expression) => { const r = await ch.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; } };
  }
  const proc = spawn(b.exe, ['--remote-debugging-port', String(port), '--profile', profile, '--no-remote', '--new-instance', ...(headless ? ['--headless'] : []), 'about:blank'], { stdio: 'ignore', detached: !WIN });
  let ch = null;
  for (let i = 0; i < 80 && !ch; i++) { await sleep(300); ch = await channel(`ws://127.0.0.1:${port}/session`).catch(() => null); }
  if (!ch) { proc.kill(); throw new Error('the browser did not start'); }
  await ch.send('session.new', { capabilities: {} });
  const ctx = async () => (await ch.send('browsingContext.getTree', { maxDepth: 0 })).contexts.at(-1).context;
  return { kind: 'firefox', proc, ch,
    goto: async (url) => { await ch.send('browsingContext.navigate', { context: await ctx(), url, wait: 'complete' }); },
    eval: async (expression) => { const r = await ch.send('script.evaluate', { expression, target: { context: await ctx() }, awaitPromise: true, resultOwnership: 'none' }); if (r.type === 'exception') throw new Error(r.exceptionDetails?.text || 'script error'); return r.result?.value; } };
}
// On Android the agent's browser is a web view of its own inside the app (no other program can be driven there): the
// same two operations, done by the app.
const phone = { kind: 'android', goto: async (url) => { await android.call('web', { op: 'open', url }, { timeout: 60000 }); }, eval: async (expression) => (await android.call('web', { op: 'eval', expression }, { timeout: 30000 })).value };
async function live() {
  if (android.ANDROID) return phone;
  if (session && session.ch.alive() && session.proc.exitCode == null) return session;
  session = null; return (session = await start());
}
export function close() { if (android.ANDROID) { android.call('web', { op: 'close' }).catch(() => {}); return; } const s = session; session = null; if (!s) return; s.ch.close(); try { WIN ? s.proc.kill() : process.kill(-s.proc.pid, 'SIGTERM'); } catch { try { s.proc.kill(); } catch {} } }
process.on('exit', close);

// ---- what the agent does in a page: every answer is a JSON string made inside the page ----------------------------------
const SNAP = `(() => {
  const vis = (e) => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const label = (e) => (e.innerText || e.value || e.getAttribute('aria-label') || e.placeholder || e.title || e.name || '').trim().replace(/\\s+/g, ' ').slice(0, 90);
  let n = 0; const els = [];
  for (const e of document.querySelectorAll('a[href], button, input, textarea, select, [role=button], [role=link], [contenteditable=true]')) {
    if (!vis(e) || e.type === 'hidden') continue; n++; e.setAttribute('data-wm', n);
    els.push({ n, tag: e.tagName.toLowerCase(), type: e.type || '', label: label(e), ...(e.tagName === 'A' ? { href: e.href.slice(0, 160) } : {}) });
    if (n >= 150) break;
  }
  return JSON.stringify({ url: location.href, title: document.title, text: (document.body?.innerText || '').replace(/\\n{3,}/g, '\\n\\n').slice(0, __MAX__), elements: els });
})()`;
export async function open(url) { const s = await live(); await s.goto(url); return read(); }
export async function read(max = 12000) { const s = await live(); return JSON.parse(await s.eval(SNAP.replace('__MAX__', String(max)))); }
/** What a numbered element is, without touching it (the policy looks at this before a click). */
export async function peek(n) {
  const s = await live();
  return JSON.parse(await s.eval(`(() => { const e = document.querySelector('[data-wm="${Number(n)}"]'); if (!e) return 'null'; const f = e.closest('form'); return JSON.stringify({ tag: e.tagName.toLowerCase(), type: e.type || '', label: (e.innerText || e.value || e.getAttribute('aria-label') || '').trim().slice(0, 120), inForm: !!f, formAction: f ? String(f.action).slice(0, 200) : '', url: location.href }); })()`));
}
export async function click(n) {
  const s = await live();
  const ok = await s.eval(`(() => { const e = document.querySelector('[data-wm="${Number(n)}"]'); if (!e) return false; e.scrollIntoView({ block: 'center' }); e.click(); return true; })()`);
  if (!ok) throw new Error(`there is no element ${n} on the page now; read the page again`);
  await sleep(900); return read();
}
export async function type(n, text, submit = false) {
  const s = await live();
  const ok = await s.eval(`(() => { const e = document.querySelector('[data-wm="${Number(n)}"]'); if (!e) return false; e.focus();
    const v = ${JSON.stringify(String(text))};
    if (e.isContentEditable) e.textContent = v; else { const d = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e), 'value'); d && d.set ? d.set.call(e, v) : (e.value = v); }
    e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true }));
    if (${submit ? 'true' : 'false'}) { const f = e.closest('form'); if (f) (f.requestSubmit ? f.requestSubmit() : f.submit()); else e.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true })); }
    return true; })()`);
  if (!ok) throw new Error(`there is no element ${n} on the page now; read the page again`);
  await sleep(submit ? 1500 : 200); return read();
}
// Words on a button that mean "this does something to the outside world".
export function labelEffects(label) {
  const l = String(label || '').toLowerCase(), fx = [];
  if (/\b(pay|buy|purchase|order now|place order|checkout|donate|subscribe)\b|שלם|לתשלום|קנה|קנייה|הזמן|רכישה/.test(l)) fx.push('pay', 'irreversible');
  if (/\b(send|submit|post|publish|reply|tweet|share|comment|sign up|register|apply)\b|שלח|שליחה|פרסם|הגב|שתף|הירשם|הרשמה/.test(l)) fx.push('send', 'irreversible');
  if (/\b(delete|remove|erase|discard|cancel subscription|close account)\b|מחק|מחיקה|הסר|בטל/.test(l)) fx.push('delete', 'irreversible');
  if (/\b(install|download and run|add to chrome|add extension)\b|התקן|התקנה/.test(l)) fx.push('install');
  return fx;
}
