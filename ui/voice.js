// A spoken conversation with the agent, as in WitBox's voice mode: you talk, it answers aloud, and it listens again.
// Nothing to set up and nothing leaves the computer: the microphone is recorded here as plain WAV, the agent turns it
// into text with the speech engine installed with WitMesh (core/voice.mjs), and the answer is read by the computer's
// own voices. While the agent speaks the microphone waits, so it does not hear itself.
import { T } from './ui.js';

function wav16(chunks, rate) {
  const n = chunks.reduce((a, c) => a + c.length, 0), all = new Float32Array(n); let o = 0; for (const c of chunks) { all.set(c, o); o += c.length; }
  const k = rate / 16000, len = Math.floor(n / k), buf = new ArrayBuffer(44 + len * 2), v = new DataView(buf), str = (at, s) => { for (let i = 0; i < s.length; i++) v.setUint8(at + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + len * 2, true); str(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, 16000, true); v.setUint32(28, 32000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, len * 2, true);
  for (let i = 0; i < len; i++) { // each output sample is the mean of the input samples it covers
    const a = Math.floor(i * k), b = Math.max(a + 1, Math.floor((i + 1) * k)); let s = 0; for (let j = a; j < b && j < n; j++) s += all[j];
    const x = Math.max(-1, Math.min(1, s / (b - a))); v.setInt16(44 + i * 2, x < 0 ? x * 0x8000 : x * 0x7fff, true);
  }
  return new Blob([buf], { type: 'audio/wav' });
}
const isHe = (t) => /[\u0590-\u05ff]/.test(t);
const plain = (t) => String(t).replace(/```[\s\S]*?```/g, ' ').replace(/`([^`]*)`/g, '$1').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/^[#>\-*\s]+/gm, '').replace(/[*_~|]/g, '').replace(/https?:\/\/\S+/g, ' ').trim();
const voices = () => (window.speechSynthesis ? speechSynthesis.getVoices() : []);
if (window.speechSynthesis) speechSynthesis.onvoiceschanged = () => {};
export const voiceFor = (he) => { const v = voices(), re = he ? /^(he|iw)/i : /^en/i; return v.find((x) => re.test(x.lang) && x.localService) || v.find((x) => re.test(x.lang)) || null; };

/**
 * opts: send(text) → a promise that ends when the agent finished the turn · speakOn() → read answers aloud?
 *       onState('listen' | 'hear' | 'think' | 'speak' | 'off') · onHeard(text) · onNote(text)
 * → { start(), stop(), say(text), mute(on), muted, skip(), active }
 */
export function createVoice({ send, speakOn = () => true, onState = () => {}, onHeard = () => {}, onNote = () => {} }) {
  let stream = null, ctx = null, node = null, state = 'off', muted = false, busy = false, noVoiceTold = false;
  let pre = [], cur = [], speaking = false, above = 0, quiet = 0, spoken = 0, noise = 0.004;
  const queue = []; let talking = false, pendingTurn = false;
  const set = (s) => { if (state !== s) { state = s; onState(s); } };
  const blockMs = () => 128000 / ctx.sampleRate;

  function onAudio(c) {
    if (state === 'off') return;
    let e = 0; for (let i = 0; i < c.length; i++) e += c[i] * c[i]; const rms = Math.sqrt(e / c.length), ms = blockMs();
    if (muted || busy || talking || queue.length) { pre = []; cur = []; speaking = false; above = 0; return; }
    const thr = Math.max(0.012, noise * 3.2);
    if (!speaking) {
      pre.push(c); if (pre.length * ms > 350) pre.shift();
      if (rms > thr) above += ms; else { above = Math.max(0, above - ms); noise = noise * 0.97 + rms * 0.03; }
      if (above >= 110) { speaking = true; cur = pre.slice(); pre = []; quiet = 0; spoken = above; set('hear'); }
      return;
    }
    cur.push(c);
    if (rms > thr * 0.75) { quiet = 0; spoken += ms; } else quiet += ms;
    const total = cur.length * ms;
    if ((quiet >= 950 && spoken >= 280) || total > 45000) { const take = cur; cur = []; speaking = false; above = 0; heard(take); }
    else if (quiet >= 1600) { cur = []; speaking = false; above = 0; set('listen'); } // a noise, not speech
  }
  async function heard(chunks) {
    busy = true; set('think');
    try {
      const r = await fetch('/api/voice/stt', { method: 'POST', headers: { 'content-type': 'audio/wav' }, body: wav16(chunks, ctx.sampleRate) }), j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'stt');
      const text = String(j.text || '').trim();
      if (text && state !== 'off') { onHeard(text); pendingTurn = true; try { await send(text); } finally { pendingTurn = false; } }
    } catch (e) { onNote(T('זיהוי הדיבור נכשל: ', 'Speech recognition failed: ') + e.message); }
    busy = false; settle();
  }
  const settle = () => { if (state === 'off') return; set(talking || queue.length ? 'speak' : busy ? 'think' : 'listen'); };

  function next() {
    if (talking || !queue.length || state === 'off') return settle();
    const text = queue.shift(), he = isHe(text), v = voiceFor(he);
    if (!window.speechSynthesis || !v) {
      if (he && !noVoiceTold) { noVoiceTold = true; onNote(T('במחשב הזה לא מותקן קול בעברית, ולכן התשובה מוצגת בכתב. מוסיפים קול עברי בהגדרות המחשב (שפה ודיבור).', 'No Hebrew voice is installed on this computer, so the answer is shown in writing. Add a Hebrew voice in the computer\'s language and speech settings.')); }
      queue.length = 0; return settle();
    }
    const u = new SpeechSynthesisUtterance(text); u.voice = v; u.lang = v.lang; u.rate = 1.05;
    talking = true; set('speak');
    const done = () => { if (!talking) return; talking = false; clearTimeout(guard); setTimeout(next, 60); };
    const guard = setTimeout(done, Math.max(4000, text.length * 140)); // a voice that never reports its end must not hold the conversation
    u.onend = done; u.onerror = done; speechSynthesis.speak(u);
  }
  /** The agent said something: read it, a sentence at a time. */
  function say(text) {
    if (state === 'off' || !speakOn()) return;
    for (const s of plain(text).split(/(?<=[.!?…:\n])\s+/).map((x) => x.trim()).filter((x) => x.length > 1)) queue.push(s.slice(0, 400));
    next();
  }
  function skip() { queue.length = 0; try { speechSynthesis.cancel(); } catch {} talking = false; settle(); }

  async function start() {
    if (state !== 'off') return;
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
    ctx = new AudioContext(); await ctx.resume().catch(() => {});
    await ctx.audioWorklet.addModule('rec-worklet.js');
    node = new AudioWorkletNode(ctx, 'wm-rec', { numberOfInputs: 1, numberOfOutputs: 1 });
    node.port.onmessage = (e) => onAudio(e.data);
    const sink = ctx.createGain(); sink.gain.value = 0;
    ctx.createMediaStreamSource(stream).connect(node); node.connect(sink); sink.connect(ctx.destination);
    voices(); busy = false; talking = false; queue.length = 0; muted = false; set('listen');
  }
  function stop() {
    set('off'); queue.length = 0; try { speechSynthesis.cancel(); } catch {}
    try { node?.disconnect(); } catch {} try { stream?.getTracks().forEach((t) => t.stop()); } catch {} try { ctx?.close(); } catch {}
    stream = ctx = node = null; talking = busy = false;
  }
  return { start, stop, say, skip, mute(on) { muted = !!on; }, get muted() { return muted; }, get active() { return state !== 'off'; }, get state() { return state; }, get inTurn() { return pendingTurn; } };
}
