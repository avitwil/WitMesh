// The local interface: chat (typed or spoken), approvals, memory, scheduled tasks, devices, settings.
// It talks only to the agent on this computer (same origin, loopback).
import { qrMatrix } from './qr.js';

const S = { state: null, tab: 'chat', conv: null, items: [], running: false, live: '', localOnly: false, memory: null, routines: [], convs: [], modal: null, mic: false, spokeLast: false };
const T = (he, en) => (S.state?.config.lang === 'en' ? en : he);
const api = async (path, body) => {
  const r = await fetch(path, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error(j.error || r.statusText), { code: j.code, status: r.status }); return j;
};
const h = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) { if (v == null || v === false) continue; if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (k === 'class') e.className = v; else if (k === 'value') e.value = v; else if (k === 'checked' || k === 'disabled' || k === 'selected') e[k] = !!v; else e.setAttribute(k, v === true ? '' : v); }
  for (const c of kids.flat(9)) if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(String(c)));
  return e;
};
let toastT; const toast = (t, ms = 4000) => { document.querySelector('.toast')?.remove(); document.body.append(h('div', { class: 'toast', role: 'status' }, t)); clearTimeout(toastT); toastT = setTimeout(() => document.querySelector('.toast')?.remove(), ms); };
const guard = (fn) => async (...a) => { try { return await fn(...a); } catch (e) { toast(e.message); } };
const when = (t) => (t ? new Date(t).toLocaleString(S.state.config.lang === 'en' ? 'en-GB' : 'he-IL', { dateStyle: 'short', timeStyle: 'short' }) : '');

async function refresh() { S.state = await api('/api/state'); document.documentElement.lang = S.state.config.lang; document.documentElement.dir = S.state.config.lang === 'en' ? 'ltr' : 'rtl'; }
async function loadTab() {
  if (S.tab === 'memory') S.memory = await api('/api/memory');
  if (S.tab === 'tasks') S.routines = (await api('/api/routines')).list;
  if (S.tab === 'chat') { S.convs = (await api('/api/conversations')).list; if (S.conv) { const c = await api('/api/conversation?id=' + encodeURIComponent(S.conv)); S.items = c.items; S.running = c.running; } }
}

// ---- proving it is the user (for a change of permissions) ------------------------------------------------------------------
function askAuth(title) {
  return new Promise((resolve) => {
    const st = S.state, many = st.manyDevices && st.config.security.totp, close = (v) => { S.modal = null; render(); resolve(v); };
    let field;
    S.modal = h('div', { class: 'modal' }, h('form', { class: 'card', onsubmit: (e) => { e.preventDefault(); close(many ? { code: field.value } : { method: 'password', password: field.value }); } },
      h('h2', {}, title),
      many ? [h('p', { class: 'mute' }, T('יש יותר ממכשיר אחד: צריך קוד מאפליקציית האימות, ואחריו אישור ממכשיר אחר שלך.', 'There is more than one device: a code from your authenticator app is needed, and then a yes on another of your devices.')),
        h('label', { class: 'f' }, T('קוד בן 6 ספרות', '6-digit code'), field = h('input', { type: 'text', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 6, required: true }))]
        : [h('p', { class: 'mute' }, T('כדי לשנות הרשאות צריך לוודא שזה אתה: סיסמת המחשב' + (st.authMethods.biometric ? ' או טביעת אצבע.' : '.'), "To change permissions the computer checks it is you: the computer's password" + (st.authMethods.biometric ? ' or a fingerprint.' : '.'))),
          h('label', { class: 'f' }, T('סיסמת המחשב', "The computer's password"), field = h('input', { type: 'password', autocomplete: 'current-password', required: true }))],
      h('div', { class: 'row', style: 'margin-top:12px' }, h('button', { class: 'b' }, T('המשך', 'Continue')),
        !many && st.authMethods.biometric && h('button', { type: 'button', class: 'g', onclick: () => close({ method: 'biometric' }) }, T('טביעת אצבע', 'Fingerprint')),
        h('button', { type: 'button', class: 'g', onclick: () => close(null) }, T('ביטול', 'Cancel')))));
    render(); setTimeout(() => field.focus(), 30);
  });
}
async function withAuth(title, call) {
  const auth = await askAuth(title); if (!auth) return false;
  if (S.state.manyDevices) toast(T('ממתין לאישור במכשיר אחר…', 'Waiting for a yes on another device…'), 120000);
  try { await call(auth); toast(T('נשמר', 'Saved')); await refresh(); await loadTab(); render(); return true; } catch (e) { toast(e.message, 6000); return false; }
}

// ---- approvals (shown above every tab) --------------------------------------------------------------------------------------
const FX = { delete: ['מחיקה', 'delete'], send: ['שליחה', 'send'], pay: ['תשלום', 'payment'], install: ['התקנה', 'install'], system: ['הגדרות מערכת', 'system settings'], irreversible: ['אי אפשר לבטל', 'cannot be undone'], elevate: ['הרשאות מנהל', 'administrator'] };
function approvalCard(a) {
  const decide = (d) => guard(async () => { await api('/api/approval', { id: a.id, decision: d }); })();
  let title, body = [];
  if (a.kind === 'tool') { title = a.reason === 'leaves-device' ? T('משימה מקומית: לשלוח למכשיר אחר?', 'Local task: send it to another device?') : T('הסוכן מבקש אישור', 'The agent asks for approval');
    body = [h('div', { class: 'row' }, h('b', {}, a.tool), (a.effects || []).map((f) => h('span', { class: 'pill w' }, T(...(FX[f] || [f, f])))), a.source === 'peer' && h('span', { class: 'pill' }, T('ביקש: ', 'asked by: ') + a.peerName), a.source === 'routine' && h('span', { class: 'pill' }, T('משימה מתוזמנת', 'scheduled task'))), a.summary && h('div', {}, a.summary), h('pre', {}, JSON.stringify(a.input, null, 1))]; }
  else if (a.kind === 'cloud') { title = T('משימה מקומית: לשלוח למודל בענן?', 'Local task: send it to a cloud model?'); body = [h('div', {}, `${a.provider} · ${a.model}`), h('pre', {}, a.text)]; }
  else if (a.kind === 'pair') { title = T('מכשיר חדש מבקש להצטרף', 'A new device asks to join'); body = [h('div', {}, `${a.peerName} · ${a.os} · ${a.role} · ${a.deviceKind}`), h('div', { class: 'mute' }, T('מאותו חשבון Tailscale: ', 'Same Tailscale account: ') + a.tailscale), h('div', { class: 'mute' }, T('מאשרים רק מכשיר שהתקנת עכשיו בעצמך.', 'Approve only a device you have just installed yourself.'))]; }
  else if (a.kind === 'peer-task') { title = T('מכשיר אחר מבקש עבודה כאן', 'Another device asks for work here'); body = [h('div', {}, a.peerName), h('pre', {}, a.text)]; }
  else if (a.kind === 'peer-approval') { title = T('אישור שינוי הרשאות במכשיר אחר', 'Approve a permission change on another device'); body = [h('div', {}, a.peerName), h('pre', {}, a.summary)]; }
  else if (a.kind === 'memory-release') { title = T('מידע מחוץ לתפקיד או רגיש: להעביר למכשיר הזה?', 'Outside this role or sensitive: bring it to this device?'); body = [h('div', {}, T('מהמכשיר: ', 'From: ') + a.peerName), h('table', {}, a.items.map((i) => h('tr', {}, h('td', {}, h('code', {}, i.key)), h('td', {}, i.topics.join(', ')), h('td', {}, i.why === 'sensitive' ? T('רגיש', 'sensitive') : T('מחוץ לתפקיד', 'outside role')))))]; }
  else { title = a.kind; body = [h('pre', {}, JSON.stringify(a, null, 1))]; }
  return h('div', { class: 'card approval warn' }, h('h2', {}, title), body, h('div', { class: 'row', style: 'margin-top:8px' }, h('button', { class: 'b', onclick: () => decide('allow') }, T('לאשר', 'Allow')), h('button', { class: 'g', onclick: () => decide('deny') }, T('לא', 'Deny'))));
}

// ---- voice --------------------------------------------------------------------------------------------------------------------
let rec = null;
function speak(text) { if (!S.state.config.voice.speak || !window.speechSynthesis) return; speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(text.replace(/[*_`#>]/g, '')); u.lang = /[\u0590-\u05ff]/.test(text) ? 'he-IL' : 'en-US'; speechSynthesis.speak(u); }
async function micToggle() {
  if (S.mic) { rec?.stop(); return; }
  const v = S.state.config.voice, SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (S.state.voice.local) {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true }), mr = new MediaRecorder(stream), chunks = [];
    mr.ondataavailable = (e) => chunks.push(e.data);
    mr.onstop = guard(async () => { stream.getTracks().forEach((t) => t.stop()); S.mic = false; render(); toast(T('מזהה דיבור…', 'Recognising…'), 60000);
      const r = await fetch('/api/voice/stt?lang=' + encodeURIComponent(v.lang), { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: new Blob(chunks) }); const j = await r.json(); document.querySelector('.toast')?.remove();
      if (!r.ok) throw new Error(j.error); if (j.text) sendMsg(j.text, 'voice'); else toast(T('לא נשמע דיבור', 'No speech heard')); });
    rec = { stop: () => mr.stop() }; mr.start(); S.mic = true; render(); return;
  }
  if (SR && v.browserStt) { const r = new SR(); r.lang = v.lang; r.onresult = (e) => sendMsg(e.results[0][0].transcript, 'voice'); r.onend = () => { S.mic = false; render(); }; r.onerror = () => toast(T('זיהוי הדיבור נכשל', 'Speech recognition failed')); rec = r; r.start(); S.mic = true; render(); return; }
  toast(T('אין במחשב הזה זיהוי דיבור מקומי. אפשר להתקין whisper.cpp ומודל, או להפעיל בהגדרות את זיהוי הדיבור של הדפדפן (הקול נשלח לשירות של הדפדפן).', "There is no local speech recognition on this computer. Install whisper.cpp and a model, or turn on the browser's speech recognition in Settings (the audio goes to the browser's service)."), 9000);
}

// ---- chat ---------------------------------------------------------------------------------------------------------------------
const sendMsg = guard(async (text, source = 'chat') => {
  text = text.trim(); if (!text || S.running) return;
  S.spokeLast = source === 'voice'; S.running = true; S.live = '';
  const r = await api('/api/chat', { conv: S.conv, text, source, localOnly: S.localOnly }).catch((e) => { S.running = false; throw e; }); S.conv = r.conv; render();
});
function onChat(conv, ev) {
  if (conv !== S.conv) { if (!S.conv && ev.kind === 'user') { S.conv = conv; } else return; }
  if (ev.kind === 'delta') { S.live += ev.text; const el = document.querySelector('.m.live'); if (el) { el.textContent = S.live; el.scrollIntoView({ block: 'end' }); return; } }
  else if (ev.kind === 'assistant') { S.live = ''; S.items.push(ev); if (S.spokeLast) speak(ev.text); }
  else if (ev.kind === 'done') { S.running = false; S.live = ''; }
  else if (ev.kind !== 'status') S.items.push(ev);
  if (S.tab === 'chat') render();
}
function chatView() {
  const st = S.state; let ta;
  const msgs = h('div', { class: 'msgs', 'aria-live': 'polite' },
    !S.items.length && h('div', { class: 'mute', style: 'margin:auto;text-align:center' }, st.config.provider ? T('אפשר לכתוב או לדבר. הסוכן עובד על המחשב הזה.', 'Type or speak. The agent works on this computer.') : T('קודם מחברים ספק מודל בהגדרות.', 'First connect a model provider in Settings.')),
    S.items.map((m) => m.kind === 'tool' ? h('div', { class: 'm tool' }, `▸ ${m.name} ${JSON.stringify(m.input).slice(0, 300)}`) : m.kind === 'tool_result' ? h('div', { class: 'm tool' + (m.isError ? ' err' : '') }, (m.isError ? '✗ ' : '✓ ') + m.text.slice(0, 600)) : h('div', { class: 'm ' + m.kind }, m.text)),
    S.running && h('div', { class: 'm assistant live' }, S.live || '…'));
  setTimeout(() => { msgs.scrollTop = msgs.scrollHeight; }, 0);
  const go = () => { const t = ta.value; ta.value = ''; sendMsg(t); };
  return h('div', { class: 'chat' },
    h('div', { class: 'row' },
      h('select', { 'aria-label': T('שיחות', 'Conversations'), onchange: guard(async (e) => { S.conv = e.target.value || null; S.items = []; await loadTab(); render(); }) }, h('option', { value: '' }, T('שיחה חדשה', 'New conversation')), S.convs.filter((c) => !/^(routine_|peer_)/.test(c.id) || c.id === S.conv).map((c) => h('option', { value: c.id, selected: c.id === S.conv }, c.title))),
      h('label', { class: 'c mute', title: T('משימה מקומית לא עוברת למודל בענן או למכשיר אחר בלי אישור', 'A local task does not go to a cloud model or another device without approval') }, h('input', { type: 'checkbox', checked: S.localOnly, onchange: (e) => { S.localOnly = e.target.checked; } }), T('משימה מקומית', 'Local task')),
      h('span', { class: 'grow' }), st.config.provider && h('span', { class: 'pill' }, st.config.provider.model + (st.config.provider.local ? T(' · מקומי', ' · local') : T(' · ענן', ' · cloud')))),
    msgs,
    h('div', { class: 'composer' },
      ta = h('textarea', { rows: 1, placeholder: T('מה לעשות?', 'What should I do?'), 'aria-label': T('הודעה', 'Message'), onkeydown: (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); go(); } } }),
      h('button', { class: 'g mic' + (S.mic ? ' on' : ''), 'aria-pressed': S.mic, title: T('דיבור', 'Speak'), onclick: guard(micToggle) }, S.mic ? T('■ עצור', '■ Stop') : T('🎙 דבר', '🎙 Speak')),
      S.running ? h('button', { class: 'd', onclick: guard(() => api('/api/stop', { conv: S.conv })) }, T('עצור', 'Stop')) : h('button', { class: 'b', onclick: go }, T('שלח', 'Send'))));
}

// ---- memory -------------------------------------------------------------------------------------------------------------------
function memoryView() {
  const m = S.memory || { items: [], conflicts: [] }, st = S.state; let key, text, scope, topics, custom = {};
  const add = guard(async () => { const r = await api('/api/memory', { key: key.value, text: text.value, scope: scope.value, topics: [topics.value] }); if (r.conflicts) toast(T('מכשיר אחר מחזיק תשובה אחרת. בחר למטה.', 'Another device holds a different answer. Choose below.')); await loadTab(); render(); });
  const settle = (c, choice) => guard(async () => { const r = await api('/api/conflict', { id: c.id, choice, text: custom[c.id]?.value }); toast(r.pending.length ? T('נשמר כאן. המכשיר השני יתעדכן כשיתחבר.', 'Saved here. The other device updates when it connects.') : T('שני המכשירים עודכנו', 'Both devices were updated')); await refresh(); await loadTab(); render(); })();
  return [
    m.conflicts.map((c) => h('div', { class: 'card approval warn' }, h('h2', {}, T('סתירה בין מכשירים: ', 'Devices disagree: '), h('code', {}, c.key)),
      h('table', {}, h('tr', {}, h('th', {}, T('כאן', 'Here') + ` · ${c.mine.deviceName} · ${when(c.mine.at)}`), h('th', {}, `${c.peerName} · ${when(c.theirs.at)}`)), h('tr', {}, h('td', {}, c.mine.text), h('td', {}, c.theirs.text || h('i', { class: 'mute' }, T('מסומן רגיש שם ולא הועבר', 'marked sensitive there; not shared'))))),
      h('div', { class: 'row', style: 'margin-top:8px' }, h('button', { class: 'b', onclick: () => settle(c, 'mine') }, T('מה שכאן נכון', 'This device is right')), c.theirs.text && h('button', { class: 'b', onclick: () => settle(c, 'theirs') }, T('המכשיר השני צודק', 'The other is right')), custom[c.id] = h('input', { type: 'text', class: 'grow', placeholder: T('או תשובה אחרת', 'or another answer') }), h('button', { class: 'g', onclick: () => settle(c, 'custom') }, T('שמור', 'Save'))))),
    h('div', { class: 'card' }, h('h2', {}, T('להוסיף לזיכרון', 'Add to memory')),
      h('div', { class: 'grid' }, h('label', { class: 'f' }, T('שם קצר (מפתח)', 'Short name (key)'), key = h('input', { type: 'text', placeholder: 'user.city' })),
        h('label', { class: 'f' }, T('של מי', 'Scope'), scope = h('select', {}, h('option', { value: 'user' }, T('ידע על המשתמש (משותף)', 'About the user (shared)')), h('option', { value: 'device' }, T('ידע של המכשיר (נשאר כאן)', 'About this device (stays here)')))),
        h('label', { class: 'f' }, T('נושא', 'Topic'), topics = h('select', {}, st.topics.map((t) => h('option', {}, t))))),
      h('label', { class: 'f', style: 'margin-top:8px' }, T('מה לזכור', 'What to remember'), text = h('textarea', { rows: 2 })),
      h('div', { class: 'row', style: 'margin-top:8px' }, h('button', { class: 'b', onclick: add }, T('שמור', 'Save')),
        st.manyDevices && h('button', { class: 'g', onclick: guard(async () => { const q = prompt(T('על מה לבדוק אצל המכשירים האחרים?', 'What should be checked with the other devices?')); if (!q) return; const r = await api('/api/memory/check', { q }); toast(T(`נשאלו ${r.asked} מכשירים · נלמדו ${r.adopted} · סתירות ${r.conflicts} · מוחזקים ${r.held}`, `Asked ${r.asked} · learned ${r.adopted} · conflicts ${r.conflicts} · held ${r.held}`), 7000); await loadTab(); render(); }) }, T('לבדוק אצל המכשירים האחרים', 'Check with the other devices')))),
    h('div', { class: 'card' }, h('h2', {}, T('זיכרון', 'Memory'), ` (${m.items.length})`), m.items.length ? h('table', {}, h('tr', {}, [T('מפתח', 'Key'), T('תוכן', 'Text'), T('סוג', 'Kind'), T('מתי ואיפה', 'When and where'), ''].map((x) => h('th', {}, x))),
      m.items.map((i) => h('tr', {}, h('td', {}, h('code', {}, i.key)), h('td', {}, i.text), h('td', {}, h('span', { class: 'pill' }, i.scope === 'device' ? T('מכשיר', 'device') : T('משתמש', 'user')), ' ', i.topics.map((t) => h('span', { class: 'pill' }, t)), i.sensitive && h('span', { class: 'pill w' }, T('רגיש', 'sensitive'))), h('td', { class: 'mute' }, when(i.at), h('br'), i.deviceName), h('td', {}, h('button', { class: 'g', onclick: guard(async () => { await api('/api/memory/forget', { id: i.id }); await loadTab(); render(); }) }, T('שכח', 'Forget')))))) : h('p', { class: 'mute' }, T('עדיין ריק.', 'Nothing yet.')))];
}

// ---- scheduled tasks ------------------------------------------------------------------------------------------------------------
function tasksView() {
  let name, prompt_, type, time, minutes, at, local;
  const sched = () => (type.value === 'daily' ? { type: 'daily', time: time.value } : type.value === 'interval' ? { type: 'interval', minutes: Number(minutes.value) } : { type: 'once', at: at.value });
  const act = (path, body) => guard(async () => { await api(path, body); await loadTab(); render(); });
  const say = (s) => (s.type === 'daily' ? T('כל יום ב-', 'daily at ') + s.time : s.type === 'interval' ? T(`כל ${s.minutes} דקות`, `every ${s.minutes} min`) : T('פעם אחת: ', 'once: ') + when(s.at));
  return [h('div', { class: 'card' }, h('h2', {}, T('משימה חדשה', 'New task')),
    h('div', { class: 'grid' }, h('label', { class: 'f' }, T('שם', 'Name'), name = h('input', { type: 'text' })),
      h('label', { class: 'f' }, T('מתי', 'When'), type = h('select', { onchange: () => { time.parentElement.hidden = type.value !== 'daily'; minutes.parentElement.hidden = type.value !== 'interval'; at.parentElement.hidden = type.value !== 'once'; } }, h('option', { value: 'daily' }, T('כל יום', 'Daily')), h('option', { value: 'interval' }, T('כל כמה דקות', 'Every N minutes')), h('option', { value: 'once' }, T('פעם אחת', 'Once')))),
      h('label', { class: 'f' }, T('שעה', 'Time'), time = h('input', { type: 'time', value: '08:00' })), h('label', { class: 'f', hidden: true }, T('דקות', 'Minutes'), minutes = h('input', { type: 'number', min: 1, value: 60 })), h('label', { class: 'f', hidden: true }, T('תאריך ושעה', 'Date and time'), at = h('input', { type: 'datetime-local' }))),
    h('label', { class: 'f', style: 'margin-top:8px' }, T('מה לעשות', 'What to do'), prompt_ = h('textarea', { rows: 2 })),
    h('div', { class: 'row', style: 'margin-top:8px' }, h('label', { class: 'c' }, local = h('input', { type: 'checkbox' }), T('משימה מקומית', 'Local task')), h('button', { class: 'b', onclick: guard(async () => { await api('/api/routines', { name: name.value, prompt: prompt_.value, schedule: sched(), localOnly: local.checked }); await loadTab(); render(); }) }, T('תזמן', 'Schedule')))),
  h('div', { class: 'card' }, h('h2', {}, T('משימות מתוזמנות', 'Scheduled tasks')), S.routines.length ? h('table', {}, S.routines.map((r) => h('tr', {}, h('td', {}, h('b', {}, r.name), h('div', { class: 'mute' }, r.prompt.slice(0, 140))), h('td', {}, say(r.schedule), h('div', { class: 'mute' }, T('הבא: ', 'next: ') + (when(r.next) || '—'))), h('td', { class: 'mute' }, r.last ? when(r.last.at) + ' · ' + (r.last.error || r.last.result || '').slice(0, 80) : ''),
    h('td', {}, h('div', { class: 'row' }, h('button', { class: 'g', onclick: act('/api/routines/run', { id: r.id }) }, T('הרץ עכשיו', 'Run now')), h('button', { class: 'g', onclick: act('/api/routines/patch', { id: r.id, enabled: !r.enabled }) }, r.enabled ? T('השהה', 'Pause') : T('הפעל', 'Resume')), h('button', { class: 'd', onclick: act('/api/routines/delete', { id: r.id }) }, T('מחק', 'Delete'))))))) : h('p', { class: 'mute' }, T('אין משימות.', 'No tasks.')))];
}

// ---- devices ----------------------------------------------------------------------------------------------------------------------
function qr(text) { const m = qrMatrix(text), c = h('canvas', { class: 'qr', width: m.length * 4, height: m.length * 4, role: 'img', 'aria-label': 'QR' }), g = c.getContext('2d'); g.fillStyle = '#000'; m.forEach((row, y) => row.forEach((on, x) => on && g.fillRect(x * 4, y * 4, 4, 4))); return c; }
let totpInfo = null;
function devicesView() {
  const st = S.state, me = st.mesh, c = st.config; let code;
  const stateText = { off: T('כבוי', 'Off'), unavailable: T('רכיב הרשת חסר', 'The network component is missing'), starting: T('מתחיל…', 'Starting…'), 'needs-login': T('צריך להתחבר ל-Tailscale', 'Sign in to Tailscale'), running: T('מחובר', 'Connected') }[me.state] || me.state;
  return [
    h('div', { class: 'card' }, h('h2', {}, T('חיבור בין מכשירים', 'Connecting devices')),
      h('p', { class: 'mute' }, T('סוכן אחד עובד בלי זה. ממכשיר שני, הסוכנים מדברים ישירות ורק דרך Tailscale, באותו חשבון. Tailscale מובנה בתוכנה ואין צורך להתקין אותו.', 'One agent works without this. From a second device on, the agents talk directly and only through Tailscale, in the same account. Tailscale is built in; nothing else to install.')),
      h('div', { class: 'row' }, h('label', { class: 'c' }, h('input', { type: 'checkbox', checked: c.mesh.enabled, onchange: guard(async (e) => { await api('/api/mesh/enable', { on: e.target.checked }); await refresh(); render(); }) }), T('להפעיל', 'Turn on')), h('span', { class: 'pill' }, stateText), me.self && h('span', { class: 'mute' }, `${me.self.name} · ${me.self.login}`),
        c.mesh.enabled && h('button', { class: 'g', onclick: guard(async () => { await api('/api/mesh/refresh', {}); await refresh(); render(); }) }, T('רענן', 'Refresh'))),
      me.state === 'needs-login' && me.authUrl && h('p', {}, T('פותחים את הקישור ומתחברים עם חשבון ה-Tailscale שלך: ', 'Open this link and sign in with your Tailscale account: '), h('a', { href: me.authUrl, target: '_blank', rel: 'noreferrer' }, me.authUrl))),
    st.totpPending && h('div', { class: 'card warn' }, h('h2', {}, T('אפליקציית אימות', 'Authenticator app')), h('p', {}, T('מעכשיו יש יותר ממכשיר אחד, ולכן שינוי הרשאות דורש קוד מאפליקציית אימות וגם אישור ממכשיר אחר. סורקים את הקוד ומקלידים את 6 הספרות כדי לסיים.', 'There is now more than one device, so changing permissions needs a code from an authenticator app and a yes from another device. Scan this and type the 6 digits to finish.')),
      totpInfo ? h('div', { class: 'row' }, qr(totpInfo.uri), h('div', {}, h('div', { class: 'mute' }, T('או להקליד ידנית:', 'or type it in:')), h('code', {}, totpInfo.secret), h('div', { class: 'row', style: 'margin-top:8px' }, code = h('input', { type: 'text', inputmode: 'numeric', maxlength: 6, 'aria-label': T('קוד', 'Code') }), h('button', { class: 'b', onclick: guard(async () => { await api('/api/mesh/totp/confirm', { code: code.value }); totpInfo = null; await refresh(); render(); }) }, T('אשר', 'Confirm')))))
        : h('button', { class: 'b', onclick: guard(async () => { totpInfo = await api('/api/mesh/totp'); render(); }) }, T('הצג קוד', 'Show the code'))),
    h('div', { class: 'card' }, h('h2', {}, T('המכשירים שלי', 'My devices')), st.devices.length ? h('table', {}, st.devices.map((d) => h('tr', {}, h('td', {}, h('b', {}, d.name), h('div', { class: 'mute' }, `${d.os} · ${st.roles[d.role]?.[c.lang] || d.role} · ${d.kind}`)), h('td', {}, h('span', { class: 'pill' }, d.online ? T('מחובר', 'online') : T('לא מחובר', 'offline')), ' ', h('span', { class: 'pill' + (d.trusted ? '' : ' w') }, d.trusted ? T('הצטרף', 'joined') : T('לא הצטרף', 'not joined'))),
      h('td', {}, h('div', { class: 'row' }, !d.trusted && d.online && h('button', { class: 'b', onclick: guard(async () => { toast(T('מאשרים במכשיר השני…', 'Approve on the other device…'), 300000); await api('/api/mesh/join', { deviceId: d.id }); toast(T('הצטרף', 'Joined')); await refresh(); render(); }) }, T('הצטרף אליו', 'Join it')),
        h('button', { class: 'd', onclick: () => withAuth(T('ביטול גישה ל-', 'Cut off ') + d.name, (auth) => api('/api/mesh/revoke', { deviceId: d.id, auth })) }, T('המכשיר אבד: בטל גישה', 'Lost: cut it off'))))))) : h('p', { class: 'mute' }, T('אין מכשירים אחרים.', 'No other devices.')),
      c.security.revoked.length > 0 && [h('h3', {}, T('מכשירים שבוטלו', 'Cut-off devices')), h('table', {}, c.security.revoked.map((r) => h('tr', {}, h('td', {}, r.name || r.deviceId), h('td', { class: 'mute' }, when(r.at)), h('td', {}, h('button', { class: 'g', onclick: () => withAuth(T('להחזיר גישה', 'Let it back in'), (auth) => api('/api/mesh/unrevoke', { deviceId: r.deviceId, auth })) }, T('החזר', 'Restore')))))), h('p', { class: 'mute' }, T('כדאי גם להסיר את המכשיר מחשבון ה-Tailscale שלך.', 'Also remove the device from your Tailscale account.'))])];
}

// ---- settings -----------------------------------------------------------------------------------------------------------------------
function settingsView() {
  const st = S.state, c = st.config, p = c.permissions; let prov, key, url, model, level, mode, role, kind, inMem, inTasks, apps, folders; const toolBoxes = {};
  const cat = () => st.catalog.find((x) => x.id === prov.value);
  const fillProv = () => { const x = cat(); url.value = c.provider?.id === x.id ? c.provider.baseUrl : x.baseUrl; key.parentElement.hidden = x.local; model.value = c.provider?.id === x.id ? c.provider.model : ''; model.placeholder = x.models[0] || ''; };
  const savePerms = () => withAuth(T('שינוי הרשאות', 'Change permissions'), (auth) => api('/api/permissions', { auth, osLevel: level.value, mode: mode.value, role: role.value, kind: kind.value, inbound: { memory: inMem.checked, tasks: inTasks.value },
    scoped: { tools: Object.entries(toolBoxes).filter(([, b]) => b.checked).map(([n]) => n), apps: apps.value.split(/[,\n]/), folders: folders.value.split('\n') } }));
  const view = [
    h('div', { class: 'card' }, h('h2', {}, T('ספק מודל', 'Model provider')), h('p', { class: 'mute' }, T('מתחברים כאן, במכשיר הזה. המפתח נשמר מוצפן במחשב ולא עובר למכשירים אחרים.', 'Connected here, on this device. The key is stored encrypted on this computer and never goes to other devices.')),
      c.provider && h('p', {}, T('מחובר: ', 'Connected: '), h('b', {}, st.catalog.find((x) => x.id === c.provider.id)?.name || c.provider.id), ' · ', c.provider.model),
      h('div', { class: 'grid' }, h('label', { class: 'f' }, T('ספק', 'Provider'), prov = h('select', { onchange: () => fillProv() }, st.catalog.map((x) => h('option', { value: x.id, selected: x.id === (c.provider?.id || 'anthropic') }, x.name)))),
        h('label', { class: 'f' }, T('מפתח API', 'API key'), key = h('input', { type: 'password', autocomplete: 'off', placeholder: c.provider?.hasKey ? T('שמור (להחלפה מקלידים חדש)', 'saved (type a new one to replace)') : '' })),
        h('label', { class: 'f' }, T('כתובת', 'Address'), url = h('input', { type: 'text', dir: 'ltr' })), h('label', { class: 'f' }, T('מודל', 'Model'), model = h('input', { type: 'text', dir: 'ltr' }))),
      h('div', { class: 'row', style: 'margin-top:8px' }, h('button', { class: 'b', onclick: guard(async (e) => { e.target.disabled = true; try { const r = await api('/api/provider/connect', { id: prov.value, apiKey: key.value, baseUrl: url.value, model: model.value }); toast(T('מחובר: ', 'Connected: ') + r.model); await refresh(); render(); } finally { e.target.disabled = false; } }) }, T('חבר ובדוק', 'Connect and test')),
        c.provider && h('button', { class: 'g', onclick: guard(async () => { await api('/api/provider/disconnect', {}); await refresh(); render(); }) }, T('נתק', 'Disconnect')))),
    h('div', { class: 'card' }, h('h2', {}, T('הרשאות', 'Permissions')), h('p', { class: 'mute' }, T('רק אתה משנה הרשאות. הסוכן לא יכול להעלות לעצמו הרשאות.', 'Only you change permissions. The agent cannot raise its own.')),
      h('div', { class: 'grid' },
        h('label', { class: 'f' }, T('רמה במחשב', 'Level on the computer'), level = h('select', {}, h('option', { value: 'user', selected: p.osLevel === 'user' }, T('משתמש רגיל', 'Regular user')), h('option', { value: 'admin', selected: p.osLevel === 'admin', disabled: !st.levels.admin }, T('אדמיניסטרטור', 'Administrator')), h('option', { value: 'root', selected: p.osLevel === 'root', disabled: !st.levels.root }, T('root: מצב מסוכן', 'root: dangerous mode')))),
        h('label', { class: 'f' }, T('אישורים', 'Approvals'), mode = h('select', {}, h('option', { value: 'full', selected: p.mode === 'full' }, T('מלאה: אישור רק לפני מה שאי אפשר לבטל', 'Full: ask only before what cannot be undone')), h('option', { value: 'partial', selected: p.mode === 'partial' }, T('חלקית: מחיקה, שליחה, תשלום, התקנה, הגדרות מערכת', 'Partial: delete, send, pay, install, system settings')), h('option', { value: 'scoped', selected: p.mode === 'scoped' }, T('נקודתית: רק מה שנבחר למטה', 'Scoped: only what is chosen below')))),
        h('label', { class: 'f' }, T('תפקיד הסוכן', 'Agent role'), role = h('select', {}, Object.entries(st.roles).map(([id, r]) => h('option', { value: id, selected: id === c.device.role }, r[c.lang])))),
        h('label', { class: 'f' }, T('סוג המכשיר', 'Device kind'), kind = h('select', {}, h('option', { value: 'desktop', selected: c.device.kind === 'desktop' }, T('מחשב אישי', 'Personal computer')), h('option', { value: 'server', selected: c.device.kind === 'server' }, T('שרת: רק מקבל עבודה', 'Server: only receives work'))))),
      !st.levels.admin && h('p', { class: 'mute' }, T('למשתמש הזה אין הרשאות מנהל במחשב, ולכן אי אפשר לבחור רמה גבוהה יותר.', 'This user has no administrator rights on this computer, so a higher level cannot be chosen.')),
      h('h3', {}, T('הרשאה נקודתית', 'Scoped')), h('div', { class: 'grid' }, st.tools.map((t) => h('label', { class: 'c', title: t.description }, toolBoxes[t.name] = h('input', { type: 'checkbox', checked: p.scoped.tools.includes(t.name) }), h('code', {}, t.name)))),
      h('div', { class: 'grid', style: 'margin-top:8px' }, h('label', { class: 'f' }, T('תוכנות מותרות (שם בכל שורה או מופרדות בפסיק)', 'Allowed programs (one per line or comma separated)'), apps = h('textarea', { rows: 2, dir: 'ltr' }, p.scoped.apps.join(', '))), h('label', { class: 'f' }, T('תיקיות מותרות (אחת בכל שורה; ריק = הכול)', 'Allowed folders (one per line; empty = all)'), folders = h('textarea', { rows: 2, dir: 'ltr' }, p.scoped.folders.join('\n')))),
      h('h3', {}, T('מה מותר למכשירים אחרים לבקש מכאן', 'What other devices may ask of this one')),
      h('div', { class: 'row' }, h('label', { class: 'c' }, inMem = h('input', { type: 'checkbox', checked: c.inbound.memory }), T('שאלות לזיכרון (ידע על המשתמש בלבד)', 'Memory questions (knowledge about the user only)')), h('label', { class: 'f' }, T('עבודה', 'Work'), inTasks = h('select', {}, [['ask', T('רק באישור כאן', 'Only with a yes here')], ['allow', T('מותר', 'Allowed')], ['deny', T('אסור', 'Not allowed')]].map(([v, l]) => h('option', { value: v, selected: c.inbound.tasks === v }, l))))),
      h('div', { class: 'row', style: 'margin-top:12px' }, h('button', { class: 'b', onclick: savePerms }, T('שמור הרשאות', 'Save permissions')), p.changedAt > 0 && h('span', { class: 'mute' }, T('שונה לאחרונה: ', 'Last changed: ') + when(p.changedAt)))),
    h('div', { class: 'card' }, h('h2', {}, T('שפה וקול', 'Language and voice')), h('div', { class: 'row' },
      h('select', { 'aria-label': T('שפה', 'Language'), onchange: guard(async (e) => { await api('/api/settings', { lang: e.target.value }); await refresh(); render(); }) }, h('option', { value: 'he', selected: c.lang === 'he' }, 'עברית'), h('option', { value: 'en', selected: c.lang === 'en' }, 'English')),
      h('label', { class: 'c' }, h('input', { type: 'checkbox', checked: c.voice.speak, onchange: guard(async (e) => { await api('/api/settings', { voice: { ...c.voice, speak: e.target.checked } }); await refresh(); }) }), T('להקריא תשובות בשיחה קולית', 'Read answers aloud in a voice conversation')),
      !st.voice.local && h('label', { class: 'c' }, h('input', { type: 'checkbox', checked: c.voice.browserStt, onchange: guard(async (e) => { await api('/api/settings', { voice: { ...c.voice, browserStt: e.target.checked } }); await refresh(); }) }), T('זיהוי דיבור של הדפדפן (הקול נשלח לשירות של הדפדפן)', "The browser's speech recognition (audio goes to the browser's service)"))),
      h('p', { class: 'mute' }, st.voice.local ? T('זיהוי הדיבור רץ במחשב הזה.', 'Speech recognition runs on this computer.') : T('אין במחשב זיהוי דיבור מקומי.', 'No local speech recognition on this computer.')))];
  setTimeout(fillProv, 0); return view;
}

// ---- first run ----------------------------------------------------------------------------------------------------------------------
function setupView() {
  const st = S.state, ent = st.enterprise; let name, role, kind, level, mode, ack;
  if (ent.managed && !st.privileges.canAdmin) return h('main', {}, h('div', { class: 'card bad' }, h('h2', {}, T('מחשב ארגוני', 'Organisation computer')), h('p', {}, T('המחשב הזה שייך לארגון. רק אדמיניסטרטור יכול להתקין בו את WitMesh.', 'This computer belongs to an organisation. Only an administrator can install WitMesh on it.'))));
  return h('main', {}, ent.managed && h('div', { class: 'card warn' }, h('h2', {}, T('אזהרה: מחשב ארגוני', 'Warning: organisation computer')), h('p', {}, T('המחשב הזה מנוהל על ידי ארגון. סוכן שעובד עליו יכול להגיע למידע של הארגון. מתקינים רק אם מותר לך.', "This computer is managed by an organisation. An agent working on it can reach the organisation's data. Install only if you are allowed to.")), h('label', { class: 'c' }, ack = h('input', { type: 'checkbox' }), T('אני אדמיניסטרטור ומותר לי להתקין', 'I am an administrator and I am allowed to install'))),
    h('div', { class: 'card' }, h('h2', {}, T('ברוכים הבאים ל-WitMesh', 'Welcome to WitMesh')), h('p', { class: 'mute' }, T('סוכן AI שמותקן על המחשב הזה ועובד עליו.', 'An AI agent installed on this computer, working on it.')),
      h('div', { class: 'grid' }, h('label', { class: 'f' }, T('שם המכשיר', 'Device name'), name = h('input', { type: 'text', value: st.config.device.name })),
        h('label', { class: 'f' }, T('תפקיד הסוכן', 'Agent role'), role = h('select', {}, Object.entries(st.roles).map(([id, r]) => h('option', { value: id }, r[st.config.lang])))),
        h('label', { class: 'f' }, T('סוג המכשיר', 'Device kind'), kind = h('select', {}, h('option', { value: 'desktop' }, T('מחשב אישי', 'Personal computer')), h('option', { value: 'server' }, T('שרת: רק מקבל עבודה', 'Server: only receives work')))),
        h('label', { class: 'f' }, T('רמה במחשב', 'Level on the computer'), level = h('select', {}, h('option', { value: 'user' }, T('משתמש רגיל (מומלץ)', 'Regular user (recommended)')), h('option', { value: 'admin', disabled: !st.levels.admin }, T('אדמיניסטרטור', 'Administrator')), h('option', { value: 'root', disabled: !st.levels.root }, T('root: מצב מסוכן', 'root: dangerous mode')))),
        h('label', { class: 'f' }, T('אישורים', 'Approvals'), mode = h('select', {}, h('option', { value: 'partial' }, T('חלקית (מומלץ)', 'Partial (recommended)')), h('option', { value: 'full' }, T('מלאה', 'Full')), h('option', { value: 'scoped' }, T('נקודתית', 'Scoped'))))),
      h('div', { class: 'row', style: 'margin-top:12px' }, h('button', { class: 'b', onclick: guard(async () => { await api('/api/setup', { name: name.value, role: role.value, kind: kind.value, osLevel: level.value, mode: mode.value, lang: st.config.lang, enterpriseAck: !!ack?.checked }); await refresh(); S.tab = 'settings'; render(); }) }, T('התחל', 'Start')),
        h('button', { class: 'g', onclick: guard(async () => { await api('/api/settings', { lang: st.config.lang === 'en' ? 'he' : 'en' }); await refresh(); render(); }) }, st.config.lang === 'en' ? 'עברית' : 'English'))));
}

// ---- frame --------------------------------------------------------------------------------------------------------------------------
const TABS = [['chat', 'שיחה', 'Chat'], ['memory', 'זיכרון', 'Memory'], ['tasks', 'משימות', 'Tasks'], ['devices', 'מכשירים', 'Devices'], ['settings', 'הגדרות', 'Settings']];
function render() {
  const st = S.state, app = document.getElementById('app'); if (!st) return;
  const body = !st.config.setupDone ? [setupView()] : [
    h('nav', {}, TABS.map(([id, he, en]) => h('button', { class: S.tab === id ? 'on' : '', 'aria-current': S.tab === id ? 'page' : null, onclick: guard(async () => { S.tab = id; await loadTab(); render(); }) }, T(he, en), id === 'memory' && st.conflicts.length ? ` (${st.conflicts.length})` : ''))),
    h('main', {}, st.approvals.map(approvalCard), S.tab === 'chat' ? chatView() : S.tab === 'memory' ? memoryView() : S.tab === 'tasks' ? tasksView() : S.tab === 'devices' ? devicesView() : settingsView())];
  app.replaceChildren(h('header', {}, h('h1', {}, 'WitMesh'), h('span', { class: 'dev' }, `${st.config.device.name} · ${st.roles[st.config.device.role]?.[st.config.lang] || ''}`), h('span', { class: 'sp' }), h('span', { class: 'pill' }, { user: T('משתמש רגיל', 'user'), admin: T('אדמיניסטרטור', 'admin'), root: T('root: מצב מסוכן', 'root: dangerous') }[st.config.permissions.osLevel])), ...body, S.modal || "");
}
function listen() {
  const es = new EventSource('/api/events'); let t;
  const soon = () => { clearTimeout(t); t = setTimeout(guard(async () => { await refresh(); if (S.tab !== 'chat') await loadTab(); if (!S.modal && !(S.tab === 'settings' || document.activeElement?.matches('input, textarea, select'))) render(); else if (S.state.approvals.length) render(); }), 150); };
  es.onmessage = (m) => { const e = JSON.parse(m.data); if (e.type === 'chat') return onChat(e.conv, e.ev); if (e.type === 'notify') toast(`${e.title}: ${e.body}`, 7000); if (e.type === 'totp-enroll') S.tab = 'devices'; soon(); };
}
await refresh(); await loadTab(); render(); listen();
