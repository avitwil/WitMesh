// The agent's voice, on this computer: the same voices WitBox speaks with (BlueTTS: Hebrew and English, natural), run
// by a small worker (tts_server.py, a copy of WitBox's) that is started when a voice conversation opens and kept
// loaded. It listens on the loopback interface only, under a path that is a secret of this run; nothing spoken or
// read leaves the computer. Where the voices are not installed the window falls back to the computer's own voice.
//   <tts folder>/bundle   the models and the voices (voices/*.json)
//   <tts folder>/py       its Python (Windows: py/python.exe, the installer brings it; else py/bin/python3)
//   <tts folder>/site     the Python packages, when they are not inside py
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { DATA, ROOT, WIN, config, uid } from './store.mjs';
import * as android from './android.mjs';

const fail = (status, message) => Object.assign(new Error(message), { status });
const isFile = (f) => { try { return fs.statSync(f).isFile(); } catch { return false; } };
const INFO = { jonathan: ['Jonathan', 'יונתן', 'm'], shira: ['Shira', 'שירה', 'f'], ethan: ['Ethan', 'איתן', 'm'], noa: ['Noa', 'נועה', 'f'], adam: ['Adam', 'אדם', 'm'], daniel: ['Daniel', 'דניאל', 'm'], david: ['David', 'דוד', 'm'], ariel: ['Ariel', 'אריאל', 'm'], michael: ['Michael', 'מיכאל', 'm'],
  maya: ['Maya', 'מאיה', 'f'], lily: ['Lily', 'לילי', 'f'], tamar: ['Tamar', 'תמר', 'f'], yael: ['Yael', 'יעל', 'f'], emma: ['Emma', 'אמה', 'f'], sara: ['Sara', 'שרה', 'f'] };
let cached = null, cachedAt = 0;
/** { py, site, bundle, names } or null when the voices are not installed here. */
export function engine() {
  if (android.ANDROID) return android.device().tts ? { android: true, names: ['phone'] } : null; // the phone's own voice, through the app
  if (cached !== null && Date.now() - cachedAt < 30000) return cached || null;
  cached = false; cachedAt = Date.now();
  for (const d of [process.env.WITMESH_TTS, path.join(ROOT, 'tts'), path.join(ROOT, 'vendor', 'tts'), path.join(DATA, 'tts')].filter(Boolean)) {
    const bundle = path.join(d, 'bundle'), py = [path.join(d, 'py', 'python.exe'), path.join(d, 'py', 'bin', 'python3')].find(isFile);
    if (!py || !isFile(path.join(bundle, 'onnx', 'vocoder.onnx'))) continue;
    let names = []; try { names = fs.readdirSync(path.join(bundle, 'voices')).filter((f) => /^[a-z0-9_-]{1,40}\.json$/.test(f)).map((f) => f.slice(0, -5)).sort(); } catch {}
    if (!names.length) continue;
    const site = path.join(d, 'site');
    cached = { py, site: fs.existsSync(site) ? site : '', bundle, names }; break;
  }
  return cached || null;
}
/** The voices installed here: [{ id, name, nameHe, gender: 'm' | 'f' | '' }], the man's voice first. */
export function voices() {
  const e = engine(); if (!e) return [];
  if (e.android) return [{ id: 'phone', name: "The phone's voice", nameHe: 'הקול של הטלפון', gender: '' }];
  const order = (n) => (n === 'jonathan' ? 0 : n === 'shira' ? 1 : 2);
  return [...e.names].sort((a, b) => order(a) - order(b) || a.localeCompare(b)).map((n) => { const i = INFO[n] || [n[0].toUpperCase() + n.slice(1), n, '']; return { id: n, name: i[0], nameHe: i[1], gender: i[2] }; });
}
export function current() { const v = voices(); return v.find((x) => x.id === config.voice.name)?.id || v[0]?.id || ''; }

let srv = null, opening = null, idle = null; // srv: { child, port, path, ready: Promise<boolean> }
const freePort = () => new Promise((res, rej) => { const s = net.createServer(); s.unref(); s.on('error', rej); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
function up(e) {
  if (srv && srv.child.exitCode === null) return srv.ready;
  return opening ||= open(e).finally(() => { opening = null; }); // one start at a time
}
async function open(e) {
  stop();
  const port = await freePort(), secret = '/' + crypto.randomBytes(18).toString('hex');
  const env = { ...process.env, PYTHONUTF8: '1', PYTHONDONTWRITEBYTECODE: '1', HF_HUB_OFFLINE: '1', ...(e.site ? { PYTHONPATH: e.site } : {}) };
  // its stdin stays open for as long as we live: the worker leaves when it closes
  const child = spawn(e.py, [path.join(ROOT, 'core', 'tts_server.py'), String(port), secret, e.bundle], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, env });
  const me = srv = { child, port, path: secret, ready: null, err: '' };
  child.on('error', () => {}); child.stdin.on('error', () => {});
  child.stderr.on('data', (d) => { me.err = (me.err + d).slice(-600); });
  me.ready = new Promise((res) => {
    const t = setTimeout(() => { if (srv === me) stop(); res(false); }, 120000); // the models take a few seconds to load
    child.stdout.on('data', (d) => { if (String(d).includes('tts ready')) { clearTimeout(t); res(true); } });
    child.on('exit', () => { clearTimeout(t); if (srv === me) srv = null; if (me.err && process.env.WITMESH_DEBUG) console.error('tts:', me.err.trim()); res(false); });
  });
  return me.ready;
}
// kept loaded while a conversation goes on; let go of a quarter of an hour after the last sentence
function touch() { clearTimeout(idle); idle = setTimeout(stop, 15 * 60 * 1000); idle.unref?.(); }
/** Start loading the voice now (the user opened a voice conversation), so the first answer does not wait for it. */
export function warm() { const e = engine(); if (e?.android) return { ok: true }; if (e) { up(e).catch(() => {}); touch(); } return { ok: !!e }; }
export function stop() { const s = srv; srv = null; clearTimeout(idle); if (s) try { s.child.kill(); } catch {} }

/** One sentence as WAV audio. */
export async function say({ text, rate = 1, voice } = {}) {
  const e = engine(); if (!e) throw fail(503, 'no voice installed');
  text = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 1200); if (!text) throw fail(400, 'nothing to say');
  if (e.android) {
    const dir = path.join(DATA, 'tmp'); fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); const f = path.join(dir, 'tts-' + uid(6) + '.wav');
    try { await android.call('tts', { text, rate: Math.max(0.6, Math.min(2, Number(rate) || 1)), file: f, lang: /[\u0590-\u05FF]/.test(text) ? 'he' : 'en' }, { timeout: 40000 }); return fs.readFileSync(f); }
    catch (err) { throw fail(503, 'tts: ' + err.message); } finally { try { fs.unlinkSync(f); } catch {} }
  }
  if (!(await up(e))) throw fail(503, 'the voice is not available');
  touch();
  const s = srv; if (!s) throw fail(503, 'the voice is not available');
  const r = await fetch(`http://127.0.0.1:${s.port}${s.path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text, rate: Math.max(0.6, Math.min(2, Number(rate) || 1)), voice: e.names.includes(voice) ? voice : current() }), signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw fail(503, 'tts: ' + (await r.text()).slice(0, 200));
  return Buffer.from(await r.arrayBuffer());
}
