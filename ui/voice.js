// A spoken conversation with the agent: a copy of WitBox's voice conversation (web/voice.js there), on this computer.
//  · You talk; a second of silence ends your turn (turning it into text starts already during that silence).
//  · The agent answers aloud in WitBox's own voices (core/tts.mjs: Jonathan, Shira), a sentence at a time while the
//    answer is still being written; each sentence's audio is prepared the moment the sentence exists, so the
//    sentences follow one another without gaps. Where the voices are not installed, the computer's voice reads.
//  · While the agent thinks or talks the microphone is not listened to, so it never cuts itself off and a noise never
//    replaces what it is doing. Tapping the face cuts it off and gives the turn back to you. The one exception: when
//    it waits for your approval it listens for a spoken yes / no (or "stop").
//  · When it finished talking it listens again by itself.
// Nothing leaves the computer: the microphone is recorded here as plain WAV and turned into text by the speech engine
// installed with WitMesh (core/voice.mjs).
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
// what is read aloud (WitBox's cleanSpeech): no code, links, marks or pictographs
const cleanSpeech = (t) => String(t).replace(/```[\s\S]*?(```|$)/g, ' ').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/https?:\/\/\S+/g, ' ').replace(/[#*_`>|~]/g, '').replace(/\p{Extended_Pictographic}/gu, '').replace(/\s+/g, ' ').trim();
const plain = (t) => String(t).replace(/```[\s\S]*?```/g, ' ').replace(/`([^`]*)`/g, '$1').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/^[#>\-*\s]+/gm, '').replace(/[*_~|]/g, '').replace(/https?:\/\/\S+/g, ' ').trim();
const voices = () => (window.speechSynthesis ? speechSynthesis.getVoices() : []);
if (window.speechSynthesis) speechSynthesis.onvoiceschanged = () => {};
export const voiceFor = (he) => { const v = voices(), re = he ? /^(he|iw)/i : /^en/i; return v.find((x) => re.test(x.lang) && x.localService) || v.find((x) => re.test(x.lang)) || null; };

const STOP = ['עצור', 'תעצור', 'עצרי', 'תעצרי', 'stop', 'די', 'חכה', 'חכי', 'רגע', 'בטל', 'תבטל', 'cancel', 'wait'];
/** A short spoken order to stop ("עצור", "stop", "חכה רגע" …). */
export function isStop(text) {
  const w = String(text).split(/\s+/).map((x) => x.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '').toLowerCase()).filter(Boolean);
  return w.length > 0 && w.length <= 4 && STOP.includes(w[0]);
}
const SENT = /(?<=[.!?…:;\n])\s+/;

/**
 * opts: send(text) → a promise that ends when the agent finished the turn · stopTask() → stop what the agent is doing
 *       intercept(text) → true when the sentence was an answer to a question on the screen (a spoken yes / no)
 *       working() → is the agent in the middle of a turn? · speakOn() → read answers aloud? · lang() → 'he' | 'en'
 *       onState('listen' | 'hear' | 'think' | 'speak' | 'off') · onHeard(text) · onNote(text) · onLevel(0..1)
 * → { start(), stop(), say(text), feed(delta), endFeed(fullText), mute(on), muted, skip(), active, state }
 */
export function createVoice({ send, intercept = () => false, stopTask = () => {}, working = () => false, waiting = () => false, neural = () => false, rate = () => 1, speakOn = () => true, lang = () => 'auto', onState = () => {}, onHeard = () => {}, onNote = () => {}, onLevel = () => {}, onSay = () => {} }) {
  let stream = null, ctx = null, node = null, state = 'off', muted = false, busy = false, noVoiceTold = false;
  let pre = [], cur = [], speaking = false, above = 0, quiet = 0, spoken = 0, noise = 0.004, echo = 0, lvlAt = 0, pow = 0, low = 1, readMs = 0, starting = false;
  let early = null;              // the transcription started during the closing silence: { ctl, promise, blocks }
  const queue = []; let playing = null, spokenTo = 0, talking = false, held = null, feedBuf = '', fed = false, tok = 0, guard = null, nowSaying = '';
  const set = (s) => { if (state !== s) { state = s; onState(s); } };
  const blockMs = () => 128000 / ctx.sampleRate;
  const settle = () => { if (state === 'off') return; set(speaking ? 'hear' : talking || queue.length ? 'speak' : busy || working() ? 'think' : 'listen'); };

  async function stt(chunks, signal) {
    const limit = AbortSignal.timeout(45000); // an engine that hangs must not leave the conversation deaf
    const r = await fetch('/api/voice/stt?lang=' + encodeURIComponent(lang()), { method: 'POST', headers: { 'content-type': 'audio/wav' }, body: wav16(chunks, ctx.sampleRate), signal: signal ? AbortSignal.any([signal, limit]) : limit }), j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'stt');
    return String(j.text || '').trim();
  }
  const dropEarly = () => { if (early) { try { early.ctl.abort(); } catch {} early = null; } };

  function onAudio(c) {
    if (state === 'off') return;
    let e = 0; for (let i = 0; i < c.length; i++) e += c[i] * c[i]; const ms = blockMs(), now = performance.now();
    // a block is a few milliseconds, far too jumpy to decide by: the level is the power smoothed over about 30 ms
    const k = Math.exp(-ms / 30); pow = pow * k + (e / c.length) * (1 - k); const rms = Math.sqrt(pow);
    if (now - lvlAt > 60) { lvlAt = now; onLevel(Math.min(1, rms * 9)); }
    // as in WitBox: the microphone is listened to only when it is the user's turn (or the agent waits for a yes / no)
    if (muted || busy || talking || queue.length || (working() && !waiting())) { dropEarly(); pre = []; cur = []; speaking = false; above = 0; return; }
    const base = Math.max(0.012, noise * 3.2), thr = base, need = 150, reading = false;
    if (!speaking) {
      pre.push(c); if (pre.length * ms > 320) pre.shift();
      if (rms > thr) above += ms; else { above = Math.max(0, above - ms * 1.5); if (!reading) noise = noise * 0.97 + rms * 0.03; }
      if (above >= need) {
        speaking = true; cur = pre.slice(); pre = []; quiet = 0; spoken = above; low = 1;
        set('hear');
      }
      return;
    }
    cur.push(c);
    const total = cur.length * ms; low = Math.min(low, rms);
    // a steady noise (a fan, a street) is louder than the threshold and never falls: after a few seconds without one
    // dip it is taken as the room's own level, so the sentence can end and the next ones must be louder than it
    if (total > 5000 && low > Math.max(0.012, noise * 3.2) * 0.75) noise = Math.max(noise, low);
    const loud = rms > Math.max(0.012, noise * 3.2) * 0.75;
    if (loud) { quiet = 0; spoken += ms; dropEarly(); } else quiet += ms;
    // the closing silence: the text is already being made while we wait to see that the sentence really ended
    if (!early && quiet >= 450 && spoken >= 260) { const ctl = new AbortController(), blocks = cur.length; early = { ctl, blocks, promise: stt(cur.slice(0, Math.max(1, blocks - Math.floor(220 / ms))), ctl.signal).catch((err) => ({ err })) }; }
    if ((quiet >= 1000 && spoken >= 260) || total > 40000) { const take = cur, e2 = early; early = null; cur = []; speaking = false; above = 0; heard(take, e2, quiet); }
    else if (quiet >= 1500) { dropEarly(); cur = []; speaking = false; above = 0; resume(); settle(); } // a noise, not speech
  }
  /** What was cut off by a noise that turned out not to be speech is read after all. */
  function resume() { if (held && held.length) { queue.push(...held); held = null; next(); } held = null; }

  async function heard(chunks, e2, q) {
    busy = true; set('think');
    try {
      let text = e2 ? await e2.promise : null;
      if (text === null || text?.err) text = await stt(chunks.slice(0, Math.max(1, chunks.length - Math.floor(Math.max(0, q - 200) / blockMs()))));
      if (state === 'off') return;
      if (!text) { resume(); }
      else {
        onHeard(text);
        if (await intercept(text)) { /* it answered a question; nothing to send */ }
        else if (working()) { if (isStop(text)) await stopTask(); } // heard while it waits for an approval: only "stop" counts
        else if (!isStop(text)) { busy = false; settle(); await send(text); }
      }
    } catch (e) { if (state !== 'off') onNote(T('זיהוי הדיבור נכשל: ', 'Speech recognition failed: ') + e.message); }
    busy = false; settle();
  }

  // ---- reading aloud ---------------------------------------------------------------------------------------------------------
  function pick(he) {
    const v = voices(), re = he ? /^(he|iw)/i : /^en/i, mine = v.filter((x) => re.test(x.lang));
    return mine.find((x) => /natural|neural|online/i.test(x.name)) || mine.find((x) => x.localService) || mine[0] || null;
  }
  // WitBox's prepare(): synthesis starts the moment a sentence exists; null → the computer's voice reads it instead
  function prepare(text) {
    if (!neural() || !ctx) return Promise.resolve(null);
    const c = ctx;
    return fetch('/api/tts', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: text.slice(0, 1200), rate: rate() }) })
      .then((r) => { if (!r.ok) throw new Error('tts ' + r.status); return r.arrayBuffer(); }).then((buf) => c.decodeAudioData(buf)).catch(() => null);
  }
  function next() {
    if (talking || !queue.length || state === 'off') return settle();
    const item = queue.shift(), text = item.text;
    talking = true; nowSaying = text; set('speak'); onSay(text);
    const my = ++tok; // only this sentence's own end counts: one that was cut must not end the next one
    const done = () => { if (my !== tok || !talking) return; talking = false; nowSaying = ''; playing = null; clearTimeout(guard); next(); };
    item.audio.then((buf) => {
      if (my !== tok || state === 'off') return; // cut off while the audio was being prepared
      if (buf && ctx) {
        const src = ctx.createBufferSource(); src.buffer = buf; src.connect(ctx.destination); src.onended = done; playing = src; src.start();
        clearTimeout(guard); guard = setTimeout(done, buf.duration * 1000 + 1500); return;
      }
      const he = isHe(text), v = pick(he);
      if (!window.speechSynthesis || !v) {
        if (he && !noVoiceTold) { noVoiceTold = true; onNote(T('במחשב הזה לא מותקן קול בעברית, ולכן התשובה מוצגת בכתב.', 'No Hebrew voice is installed on this computer, so the answer is shown in writing.')); }
        queue.length = 0; talking = false; nowSaying = ''; return settle();
      }
      const u = new SpeechSynthesisUtterance(text); u.voice = v; u.lang = v.lang; u.rate = rate();
      clearTimeout(guard); guard = setTimeout(() => { if (my === tok) { try { speechSynthesis.cancel(); } catch {} done(); } }, Math.max(4000, text.length * 140)); // a voice that never reports its end must not hold the conversation
      u.onend = done; u.onerror = done; speechSynthesis.speak(u);
    });
  }
  const push = (text) => { const t = cleanSpeech(text); if (!t) return; queue.push({ text: t, audio: prepare(t) }); next(); };
  // WitBox's rule: a sentence ends at . ! ? … : or a new line; a piece shorter than 12 letters waits for more unless the answer is complete
  function pieces(fin) {
    for (;;) {
      const k = feedBuf.search(/[.!?…:\n](\s|$)/); if (k < 0 || (k < 12 && !fin)) break;
      const piece = feedBuf.slice(0, k + 1); feedBuf = feedBuf.slice(k + 1); push(piece);
    }
    if (fin) { push(feedBuf); feedBuf = ''; }
  }
  /** The agent said something whole: read it, a sentence at a time. */
  function say(text) { if (state === 'off' || !speakOn()) return; const keep = feedBuf; feedBuf = String(text); pieces(true); feedBuf = keep; }
  /** The answer as it is being written: every sentence is read as soon as it is complete. */
  function feed(delta) {
    if (state === 'off' || !speakOn()) return;
    fed = true; feedBuf += delta;
    if (/```/.test(feedBuf) && (feedBuf.match(/```/g).length % 2)) return; // inside a code block: nothing to read yet
    pieces(false);
  }
  /** The message is complete: read what is left of it (all of it, when it did not arrive piece by piece). */
  function endFeed(full) { if (!fed) feedBuf = String(full || ''); fed = false; if (state !== 'off' && speakOn()) pieces(true); else feedBuf = ''; }
  function cut() { tok++; clearTimeout(guard); queue.length = 0; feedBuf = ''; nowSaying = ''; if (playing) { const p = playing; playing = null; p.onended = null; try { p.stop(); } catch {} } try { speechSynthesis.cancel(); } catch {} talking = false; }
  /** The agent's turn is over (also one that was stopped): nothing of it is left to carry into the next answer. */
  function turnEnd() { feedBuf = ''; fed = false; settle(); }
  /** The face was tapped: the agent is cut off (its reading, and its work when it is still at it) and the turn is the user's. */
  function skip() { const was = working(); cut(); held = null; if (was) Promise.resolve(stopTask()).catch(() => {}); settle(); }

  async function start() {
    if (state !== 'off' || starting) return;
    starting = true;
    try {
    fetch('/api/voice/warm', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).catch(() => {}); // the engine loads while the microphone opens
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
    ctx = new AudioContext(); await ctx.resume().catch(() => {});
    await ctx.audioWorklet.addModule('rec-worklet.js');
    node = new AudioWorkletNode(ctx, 'wm-rec', { numberOfInputs: 1, numberOfOutputs: 1 });
    node.port.onmessage = (e) => onAudio(e.data);
    const sink = ctx.createGain(); sink.gain.value = 0;
    ctx.createMediaStreamSource(stream).connect(node); node.connect(sink); sink.connect(ctx.destination);
    stream.getAudioTracks()[0]?.addEventListener('ended', () => { if (state !== 'off') { onNote(T('המיקרופון התנתק', 'The microphone was disconnected')); stop(); } });
    voices(); busy = false; talking = false; queue.length = 0; muted = false; speaking = false; feedBuf = ''; fed = false; held = null; pow = 0; echo = 0; set('listen');
    } catch (e) { stop(); throw e; } finally { starting = false; }
  }
  function stop() {
    dropEarly(); set('off'); cut(); clearTimeout(guard); queue.length = 0; held = null; feedBuf = ''; fed = false; try { speechSynthesis.cancel(); } catch {}
    try { node?.disconnect(); } catch {} try { stream?.getTracks().forEach((t) => t.stop()); } catch {} try { ctx?.close(); } catch {}
    stream = ctx = node = null; talking = busy = speaking = false; onLevel(0);
  }
  return { start, stop, say, feed, endFeed, skip, settle, turnEnd, mute(on) { muted = !!on; if (muted) { dropEarly(); cur = []; speaking = false; } settle(); }, get muted() { return muted; }, get active() { return state !== 'off'; }, get state() { return state; } };
}
