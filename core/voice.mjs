// Speech to text, on this computer. Nothing spoken leaves it.
// The same engine WitBox uses (whisper.cpp with its multilingual model): the Windows installer brings the program and
// the model with it (the "speech" folder), so talking works with no setup; on Linux the system's whisper-cli is used
// when the folder has none. The window records plain 16 kHz WAV itself, so no other program is needed.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DATA, ROOT, WIN, uid, config } from './store.mjs';
import * as plat from './platform.mjs';

const fail = (status, message) => Object.assign(new Error(message), { status });
const first = (list) => list.find((f) => { try { return fs.statSync(f).isFile(); } catch { return false; } }) || '';
const models = (dir, re) => { try { return fs.readdirSync(dir).filter((f) => re.test(f)).sort().map((f) => path.join(dir, f)); } catch { return []; } };
let cached = null, cachedAt = 0;
/** { bin, model, detect } or null when this computer has no local speech recognition. */
export function engine() {
  if (cached !== null && Date.now() - cachedAt < 30000) return cached || null;
  const dirs = [process.env.WITMESH_SPEECH, path.join(ROOT, 'speech'), path.join(DATA, 'speech'), path.join(DATA, 'models')].filter(Boolean);
  const exe = WIN ? 'whisper-cli.exe' : 'whisper-cli';
  const bin = first(dirs.map((d) => path.join(d, exe))) || plat.which('whisper-cli') || plat.which('whisper-cpp');
  const model = first([process.env.WITMESH_WHISPER_MODEL || '']) || dirs.flatMap((d) => models(d, /^ggml-.*\.bin$/))[0] || '';
  const detect = dirs.flatMap((d) => models(d, /^langid-.*\.bin$/))[0] || '';
  cached = bin && model ? { bin, model, detect } : false; cachedAt = Date.now();
  return cached || null;
}
const isWav = (b) => b.length > 44 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WAVE';
const threads = () => String(Math.max(2, Math.min(8, (os.availableParallelism?.() || os.cpus().length) - 1)));

/** audio: a WAV recording (16 kHz mono is best), or anything ffmpeg reads when ffmpeg is here. lang: he | en | auto. */
// The model sometimes loops on a short recording: the same sentence two or more times in a row is said once.
export function once(text) {
  const parts = text.match(/[^.!?…]+[.!?…]*\s*/g) || [text], out = [];
  for (const p of parts) { const k = p.trim(); if (k.length > 8 && out.length && out.at(-1).trim() === k) continue; out.push(p); }
  return out.join('').trim();
}

export async function transcribe(audio, lang) {
  const w = engine(); if (!w) throw fail(501, 'no local speech recognition on this computer');
  const base = path.join(os.tmpdir(), 'wm-' + uid(6)), src = base + '.in', wav = base + '.wav';
  try {
    if (isWav(audio)) fs.writeFileSync(wav, audio, { mode: 0o600 });
    else {
      if (!plat.which('ffmpeg')) throw fail(400, 'the recording is not a WAV file');
      fs.writeFileSync(src, audio, { mode: 0o600 });
      const c = await plat.run('ffmpeg', ['-y', '-loglevel', 'error', '-i', src, '-ar', '16000', '-ac', '1', wav], { timeout: 30000 });
      if (c.code !== 0) throw fail(400, 'the recording could not be read');
    }
    // A short recording does not need the model's whole 30-second window: a narrower one (-ac) is several times faster.
    const secs = Math.max(1, (fs.statSync(wav).size - 44) / 32000), ac = Math.ceil((secs + 0.3) * 50); // a window much wider than the speech makes the model say the sentence again and again
    let l = ['he', 'en'].includes(lang) ? lang : 'auto';
    if (l === 'auto' && w.detect) { // a small model names the language first (WitBox does the same)
      const d = await plat.run(w.bin, ['-m', w.detect, '-dl', '-t', threads(), '-f', wav], { timeout: 60000 });
      const m = /auto-detected language: ([a-z]{2,3})/.exec(d.out || ''); l = m && ['he', 'en'].includes(m[1]) ? m[1] : config.lang === 'en' ? 'en' : 'he';
    }
    const r = await plat.run(w.bin, ['-m', w.model, '-l', l, ...(l !== 'auto' && ac < 1400 ? ['-ac', String(Math.max(256, ac))] : []), '-nf', '-nt', '-np', '-t', threads(), '-f', wav], { timeout: 180000, stderr: false });
    if (r.code !== 0) throw fail(500, 'speech recognition failed');
    const text = once(r.out.replace(/\[[^\]]*\]|\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim());
    // what the model writes for silence or noise is not something the user said
    return /^(תודה( רבה)?|thank you\.?|thanks for watching\.?|you|\.+|כתוביות.*|תרגום.*)$/i.test(text) && secs < 2.5 ? '' : text;
  } finally { for (const f of [src, wav]) try { fs.unlinkSync(f); } catch {} }
}
