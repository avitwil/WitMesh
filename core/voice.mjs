// Speech to text, on this computer. Nothing spoken leaves it.
// As in WitBox Live (live/core/src/voice.rs): the engine is whisper.cpp's server, started once and kept loaded, so a
// sentence is turned into text in about a second instead of loading the model again for every sentence. It listens on
// the loopback interface only, under a path that is a secret of this run. Where there is no whisper-server, the
// one-shot whisper-cli is used.
// The same engine WitBox uses (whisper.cpp with its multilingual model): the Windows installer brings the program and
// the model with it (the "speech" folder), so talking works with no setup; on Linux the system's whisper-cli is used
// when the folder has none. The window records plain 16 kHz WAV itself, so no other program is needed.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { DATA, ROOT, WIN, uid, config } from './store.mjs';
import * as android from './android.mjs';
import * as plat from './platform.mjs';

const fail = (status, message) => Object.assign(new Error(message), { status });
const first = (list) => list.find((f) => { try { return fs.statSync(f).isFile(); } catch { return false; } }) || '';
const models = (dir, re) => { try { return fs.readdirSync(dir).filter((f) => re.test(f)).sort().map((f) => path.join(dir, f)); } catch { return []; } };
let cached = null, cachedAt = 0;
/** { bin, server, model, detect } or null when this computer has no local speech recognition. */
export function engine() {
  if (android.ANDROID) return android.device().speech ? { android: true } : null; // the phone's own speech recognition, through the app
  if (cached !== null && Date.now() - cachedAt < 30000) return cached || null;
  const dirs = [process.env.WITMESH_SPEECH, path.join(ROOT, 'speech'), path.join(DATA, 'speech'), path.join(DATA, 'models')].filter(Boolean);
  const exe = WIN ? 'whisper-cli.exe' : 'whisper-cli', srv = WIN ? 'whisper-server.exe' : 'whisper-server';
  const server = process.env.WITMESH_NO_SPEECH_SERVER ? '' : first(dirs.map((d) => path.join(d, srv))) || plat.which('whisper-server') || '';
  const bin = first(dirs.map((d) => path.join(d, exe))) || plat.which('whisper-cli') || plat.which('whisper-cpp') || '';
  const model = first([process.env.WITMESH_WHISPER_MODEL || '']) || dirs.flatMap((d) => models(d, /^ggml-.*\.bin$/))[0] || '';
  const detect = dirs.flatMap((d) => models(d, /^langid-.*\.bin$/))[0] || '';
  cached = (bin || server) && model ? { bin, server, model, detect } : false; cachedAt = Date.now();
  return cached || null;
}
const isWav = (b) => b.length > 44 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WAVE';
const threads = () => String(Math.max(2, Math.min(8, (os.availableParallelism?.() || os.cpus().length) - 1)));

/**
 * What the model writes for one sentence, cleaned (WitBox Live's rules): direction marks out, a sentence the model
 * echoed kept once, and its stock phrases for silence and noise ("תודה רבה", "thanks for watching") dropped.
 */
export function clean(text) {
  let t = String(text || '').replace(/\[[^\]]*\]|\([^)]*\)/g, ' ').replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069\ufffd]/g, '').replace(/\s+/g, ' ').trim();
  const words = t.split(' '), bare = (w) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
  for (let n = 3; n <= words.length / 2; n++) { // the first n words come straight back: keep one copy, however far the echo ran
    let same = true; for (let i = 0; i < n && same; i++) same = bare(words[i]) === bare(words[n + i]);
    if (same) { t = words.slice(0, n).join(' '); break; }
  }
  t = once(t);
  const b = bare(t).toLowerCase();
  return !b || ['תודה רבה', 'תודה', 'thank you', 'thanks for watching', 'you', 'כתוביות', 'תרגום'].includes(b) || /^(כתוביות|תרגום)( וכתוביות| ותרגום)?( על ידי| בידי| מאת|:|$)/.test(b) || /^(subtitles|captions|translated) by /.test(b) ? '' : t;
}
// The model sometimes loops at the end of a recording: it says the sentence, or its last part, again and then trails
// off. A sentence that only repeats one already said (or the end of the one before it) is left out.
export function once(text) {
  const parts = text.match(/[^.!?…]+[.!?…]*\s*/g) || [text], norm = (x) => x.replace(/[^\p{L}\p{N} ]+/gu, '').replace(/\s+/g, ' ').trim().toLowerCase();
  const said = new Set(); let out = '', last = '', looped = false;
  for (const p of parts) {
    const k = norm(p);
    if (k.length > 5 && (said.has(k) || (last.length > k.length && last.endsWith(k)))) { looped = true; continue; } // the same sentence again, or the tail of the one before
    if (looped && k.length < 10) continue; // what trails off after a loop
    out += p; said.add(k); last = k;
  }
  return out.trim();
}

// ---- the engine that stays loaded ------------------------------------------------------------------------------------------
let srv = null, opening = null; // srv: { child, port, path, ready: Promise<boolean>, model }
const freePort = () => new Promise((res, rej) => { const s = net.createServer(); s.unref(); s.on('error', rej); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
function up(w) {
  if (srv && srv.model === w.model && srv.child.exitCode === null) return srv.ready;
  return opening ||= open(w).finally(() => { opening = null; }); // one start at a time
}
async function open(w) {
  stop();
  const port = await freePort(), secret = '/' + crypto.randomBytes(18).toString('hex');
  // no folder of static files: nothing at all is served outside the secret path
  const child = spawn(w.server, ['-m', w.model, '-t', threads(), '--host', '127.0.0.1', '--port', String(port), '--request-path', secret, '--public', path.join(os.tmpdir(), 'wm-none' + secret.slice(1, 9)), '-nt'], { stdio: 'ignore', windowsHide: true });
  const me = srv = { child, port, path: secret, model: w.model, ready: null };
  child.on('error', () => {}); child.on('exit', () => { if (srv === me) srv = null; });
  me.ready = (async () => { // the model takes a few seconds to load; up when our own child answers on our path
    for (let i = 0; i < 240; i++) {
      if (child.exitCode !== null || srv !== me) return false;
      try { const r = await fetch(`http://127.0.0.1:${port}${secret}/`, { signal: AbortSignal.timeout(1500) }); await r.arrayBuffer(); return true; } catch {}
      await new Promise((r) => setTimeout(r, 250));
    }
    if (srv === me) stop(); // it never came up: the next sentence starts it afresh instead of waiting on it for ever
    return false;
  })();
  return me.ready;
}
/** Start loading the engine now (the user opened a voice conversation), so the first sentence does not wait for it. */
export function warm() { const w = engine(); if (w?.android) return { ok: true, server: false }; if (w?.server) { up(w).catch(() => {}); touch(); } return { ok: !!w, server: !!w?.server }; }
export function stop() { const s = srv; srv = null; if (s) try { s.child.kill(); } catch {} }
process.on('exit', stop);
// an engine nobody has spoken to for a while gives its memory back
let idleT = null; function touch() { clearTimeout(idleT); idleT = setTimeout(stop, 15 * 60000); idleT.unref?.(); }

async function viaServer(w, wav, lang, secs, signal) {
  if (!(await up(w))) throw fail(503, 'the speech engine did not start');
  touch();
  const form = new FormData();
  form.set('response_format', 'json'); form.set('language', lang); form.set('no_timestamps', 'true');
  // one pass, no second tries: the time a sentence takes is then the same every time (a repeat, when the model
  // makes one, is taken out by clean())
  form.set('temperature', '0'); form.set('temperature_inc', '0'); form.set('beam_size', '1'); form.set('best_of', '1');
  // the model's work grows with its audio window: the window covers the clip with some room to spare, not 30 seconds
  form.set('audio_ctx', String(Math.max(300, Math.min(1500, Math.floor(secs * 50) + 110))));
  form.set('file', new Blob([wav], { type: 'audio/wav' }), 'a.wav');
  const r = await fetch(`http://127.0.0.1:${srv.port}${srv.path}/inference`, { method: 'POST', body: form, signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(120000)]) : AbortSignal.timeout(120000) });
  if (!r.ok) throw fail(500, 'speech recognition failed');
  return (await r.json()).text || '';
}
async function viaCli(w, wavFile, lang, secs, signal) {
  const ac = Math.ceil((secs + 0.3) * 50);
  const r = await plat.run(w.bin, ['-m', w.model, '-l', lang, ...(lang !== 'auto' && ac < 1400 ? ['-ac', String(Math.max(256, ac))] : []), '-nf', '-nt', '-np', '-t', threads(), '-f', wavFile], { timeout: 180000, stderr: false, signal });
  if (r.code !== 0) throw fail(500, 'speech recognition failed');
  return r.out;
}

/** audio: a WAV recording (16 kHz mono is best), or anything ffmpeg reads when ffmpeg is here. lang: he | en | auto. */
export async function transcribe(audio, lang, { signal } = {}) {
  const w = engine(); if (!w) throw fail(501, 'no local speech recognition on this computer');
  if (w.android) { // the recording goes to the phone's recogniser as a file inside the app's own storage, and is deleted after
    if (!isWav(audio)) throw fail(400, 'the recording is not a WAV file');
    const dir = path.join(DATA, 'tmp'); fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); const f = path.join(dir, 'stt-' + uid(6) + '.wav');
    try { fs.writeFileSync(f, audio, { mode: 0o600 }); const l = ['he', 'en'].includes(lang) ? lang : config.lang === 'en' ? 'en' : 'he';
      return clean((await android.call('stt', { file: f, lang: l }, { timeout: 60000, signal })).text || ''); }
    catch (e) { if (e.name === 'AbortError') throw e; throw fail(e.code === 'none' ? 501 : 500, e.message); }
    finally { try { fs.unlinkSync(f); } catch {} }
  }
  const base = path.join(os.tmpdir(), 'wm-' + uid(6)), src = base + '.in', wav = base + '.wav';
  try {
    let buf = audio;
    if (!isWav(audio)) {
      if (!plat.which('ffmpeg')) throw fail(400, 'the recording is not a WAV file');
      fs.writeFileSync(src, audio, { mode: 0o600 });
      const c = await plat.run('ffmpeg', ['-y', '-loglevel', 'error', '-i', src, '-ar', '16000', '-ac', '1', wav], { timeout: 30000 });
      if (c.code !== 0) throw fail(400, 'the recording could not be read');
      buf = fs.readFileSync(wav);
    }
    const secs = Math.max(0.5, (buf.length - 44) / 32000);
    let l = ['he', 'en'].includes(lang) ? lang : 'auto';
    if (l === 'auto' && w.detect && w.bin) { // a small model names the language first (WitBox does the same)
      if (buf !== audio || !fs.existsSync(wav)) fs.writeFileSync(wav, buf, { mode: 0o600 });
      const d = await plat.run(w.bin, ['-m', w.detect, '-dl', '-t', threads(), '-f', wav], { timeout: 60000 });
      const m = /auto-detected language: ([a-z]{2,3})/.exec(d.out || ''); l = m && ['he', 'en'].includes(m[1]) ? m[1] : config.lang === 'en' ? 'en' : 'he';
    }
    let out;
    if (w.server) { try { out = await viaServer(w, buf, l, secs, signal); } catch (e) { if (!w.bin || signal?.aborted) throw e; } } // a sentence nobody waits for any more is not done a second way
    if (out === undefined) { fs.writeFileSync(wav, buf, { mode: 0o600 }); out = await viaCli(w, wav, l, secs, signal); }
    return clean(out);
  } finally { for (const f of [src, wav]) try { fs.unlinkSync(f); } catch {} }
}
