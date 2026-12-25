// WitMesh's window: the conversation with the agent on this computer, typed or spoken. Everything else (models,
// permissions, memory, tasks, devices, WitBox) is behind the small gear. The same page also draws the small windows of
// the program: the avatar on the screen (?view=avatar), its menu (?view=menu) and the chat next to it (?view=mini).
import { S, T, h, icon, ibtn, api, toast, avatar, mdEl, plainEl, applyPrefs, statusText } from './ui.js';
import { V, shell, guard, refresh, me, askAuth } from './base.js';
import { createVoice } from './voice.js';
import { openSettings, renderSettings, setupView } from './settings.js';

const app = document.getElementById('app');
const CONV = 'wmConv';
const convNow = () => localStorage.getItem(CONV) || null;
const setConv = (id) => { V.conv = id; if (id) localStorage.setItem(CONV, id); else localStorage.removeItem(CONV); };

// ---- tools, in words ---------------------------------------------------------------------------------------------------------
const TOOL = {
  file_list: ['רשימת קבצים', 'Listing files', 'folder'], file_read: ['קורא קובץ', 'Reading a file', 'file'], file_write: ['כותב קובץ', 'Writing a file', 'edit'], file_edit: ['עורך קובץ', 'Editing a file', 'edit'],
  file_search: ['מחפש בקבצים', 'Searching files', 'search'], file_move: ['מעביר קובץ', 'Moving a file', 'folder'], file_delete: ['מוחק קובץ', 'Deleting a file', 'trash'], run_command: ['מריץ פקודה', 'Running a command', 'kbd'],
  app_open: ['פותח תוכנה', 'Opening a program', 'monitor'], browser_open: ['פותח דף בדפדפן', 'Opening a page', 'monitor'], browser_read: ['קורא את הדף', 'Reading the page', 'eye'], browser_click: ['לוחץ בדף', 'Clicking on the page', 'hand'],
  browser_type: ['מקליד בדף', 'Typing on the page', 'kbd'], web_fetch: ['קורא מהאינטרנט', 'Reading from the web', 'cloud'], memory_save: ['שומר בזיכרון', 'Saving to memory', 'brain'], memory_search: ['מחפש בזיכרון', 'Searching memory', 'brain'],
  memory_forget: ['שוכח מהזיכרון', 'Forgetting', 'brain'], task_schedule: ['מתזמן משימה', 'Scheduling a task', 'clock'], task_list: ['משימות מתוזמנות', 'Scheduled tasks', 'clock'], task_cancel: ['מבטל משימה', 'Cancelling a task', 'clock'],
  devices_list: ['המכשירים שלי', 'My devices', 'devices'], device_ask: ['מבקש ממכשיר אחר', 'Asking another device', 'devices'],
};
const toolWhat = (i) => { const a = i.input || {}; return String(a.path || a.command || a.url || a.query || a.target || a.name || a.key || a.text || '').replace(/\s+/g, ' ').slice(0, 90); };
const FX = { delete: ['מחיקה', 'delete'], send: ['שליחה', 'send'], pay: ['תשלום', 'payment'], install: ['התקנה', 'install'], system: ['הגדרות מערכת', 'system settings'], irreversible: ['אי אפשר לבטל', 'cannot be undone'], elevate: ['הרשאות מנהל', 'administrator'] };

// ---- approvals: shown in the conversation, answered only here ------------------------------------------------------------------------
function approvalCard(a) {
  const decide = (d, extra) => guard(async () => { await api('/api/approval', { id: a.id, decision: d, ...extra }); })();
  let title, body = [], allow = () => decide('allow'), yes = T('לאשר', 'Allow');
  if (a.kind === 'tool') { const t = TOOL[a.tool]; title = a.reason === 'leaves-device' ? T('משימה מקומית: לשלוח למכשיר אחר?', 'Local task: send it to another device?') : T('לאשר את הפעולה?', 'Allow this action?');
    body = [h('div', { class: 'row wrap', style: { gap: '6px', marginBottom: '6px' } }, h('span', { class: 'pill acc' }, t ? T(t[0], t[1]) : a.tool), (a.effects || []).map((f) => h('span', { class: 'pill warn' }, T(...(FX[f] || [f, f])))), a.source === 'peer' && h('span', { class: 'pill' }, T('ביקש: ', 'asked by: ') + a.peerName), a.source === 'routine' && h('span', { class: 'pill' }, T('משימה מתוזמנת', 'scheduled task'))),
      a.summary && h('div', { class: 'sum' }, a.summary), h('pre', {}, Object.entries(a.input || {}).map(([k, v]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`).join('\n'))]; }
  else if (a.kind === 'cloud') { title = T('משימה מקומית: לשלוח למודל בענן?', 'Local task: send it to a cloud model?'); body = [h('div', { class: 'sum' }, `${a.provider} · ${a.model}`), h('pre', {}, a.text)]; }
  else if (a.kind === 'pair') { title = T('מכשיר חדש מבקש להצטרף', 'A new device asks to join'); body = [h('div', { class: 'sum' }, `${a.peerName} · ${a.os} · ${a.role} · ${a.deviceKind}\n` + T('מאותו חשבון Tailscale: ', 'Same Tailscale account: ') + a.tailscale + '\n' + T('מאשרים רק מכשיר שהתקנת עכשיו בעצמך.', 'Approve only a device you have just installed yourself.'))]; }
  else if (a.kind === 'peer-task') { title = (a.peerName === 'WitBox' ? 'WitBox' : T('מכשיר אחר', 'Another device')) + T(' מבקש עבודה כאן', ' asks for work here'); body = [a.peerName !== 'WitBox' && h('div', { class: 'sum' }, a.peerName), h('pre', {}, a.text)]; }
  else if (a.kind === 'peer-approval') { title = T('אישור שינוי הרשאות במכשיר אחר', 'Approve a permission change on another device'); body = [h('div', { class: 'sum' }, a.peerName), h('pre', {}, a.summary)]; }
  else if (a.kind === 'memory-release') { title = T('מידע מחוץ לתפקיד או רגיש: להעביר למכשיר הזה?', 'Outside this role or sensitive: bring it to this device?'); body = [h('div', { class: 'sum' }, T('מ: ', 'From: ') + a.peerName), h('table', {}, a.items.map((i) => h('tr', {}, h('td', {}, h('code', {}, i.key)), h('td', {}, i.topics.join(', ')), h('td', {}, i.why === 'sensitive' ? T('רגיש', 'sensitive') : T('מחוץ לתפקיד', 'outside role')))))]; }
  else if (a.kind === 'witbox-settings') { // a change made in WitBox: confirmed here, with the same check as in Settings
    title = T('WitBox מבקש לשנות הגדרות במכשיר הזה', 'WitBox asks to change settings on this device'); yes = T('אשר ואמת', 'Confirm');
    body = [h('div', { class: 'sum' }, permWords(a.changes) || a.summary), h('div', { class: 'tiny', style: { marginBottom: '8px' } }, T('השינוי ייכנס לתוקף רק אחרי אימות כאן, במחשב הזה.', 'The change takes effect only after you confirm it here, on this computer.'))];
    allow = async () => { const auth = await askAuth(T('אישור שינוי מ-WitBox', 'Confirm the change from WitBox'), { haveCode: a.hasCode }); if (!auth) return; if (V.st.manyDevices) toast(T('ממתין לאישור במכשיר אחר…', 'Waiting for a yes on another device…'), 20000); decide('allow', { auth }); };
  } else { title = a.kind; body = [h('pre', {}, JSON.stringify(a, null, 1))]; }
  return h('div', { class: 'msg bot' }, h('div', { class: 'ask pending' }, h('b', {}, title), body, h('div', { class: 'btns' }, h('button', { class: 'btn acc', onclick: allow }, yes), h('button', { class: 'btn', onclick: () => decide('deny') }, T('לא', 'No')))));
}
export function permWords(n = {}) {
  const p = n.permissions, c = p?.custom, out = [];
  const MODE = { basic: T('בסיסיות', 'Basic'), full: T('מלאות', 'Full'), custom: T('לפי בחירת המשתמש', 'Custom') };
  if (p) out.push(T('הרשאות: ', 'Permissions: ') + MODE[p.mode] + (p.mode === 'custom' && c ? ` (${T('רמה', 'level')} ${c.osLevel}; ${T('שואל לפני', 'asks before')}: ${Object.keys(c.ask).filter((k) => c.ask[k]).map((k) => T(...FX[k])).join(', ') || T('כלום', 'nothing')}${c.tools.length ? `; ${c.tools.length} ${T('כלים', 'tools')}` : ''}${c.apps.length ? '; ' + c.apps.join(', ') : ''}${c.folders.length ? '; ' + c.folders.join(', ') : ''})` : ''));
  if (n.inbound) out.push(T('מותר לאחרים לבקש: זיכרון ', 'Others may ask: memory ') + (n.inbound.memory ? T('כן', 'yes') : T('לא', 'no')) + T(', עבודה ', ', work ') + ({ ask: T('באישור', 'with a yes'), allow: T('מותר', 'allowed'), deny: T('אסור', 'not allowed') }[n.inbound.tasks]));
  if (n.role) out.push(T('תפקיד: ', 'Role: ') + (V.st.roles[n.role]?.[S.lang] || n.role));
  if (n.kind) out.push(T('סוג: ', 'Kind: ') + (n.kind === 'server' ? T('שרת', 'server') : T('מחשב אישי', 'personal computer')));
  return out.join('\n');
}
// "A WitBox server works on this computer": the question, asked once; nothing is linked before a yes.
function witboxOffer() {
  const w = V.st.witbox; if (!w?.offer || V.view !== 'main') return null;
  return h('div', { class: 'msg bot' }, h('div', { class: 'ask pending' }, h('b', {}, T('נמצא שרת WitBox במחשב הזה', 'A WitBox server works on this computer')),
    h('div', { class: 'sum' }, (w.found.name ? w.found.name + '\n' : '') + T('אתה רוצה שאני אחבר אותה ל-WitBox?', 'Do you want me to connect it to WitBox?')),
    h('div', { class: 'btns' }, h('button', { class: 'btn acc', onclick: guard(async () => { await api('/api/witbox/link', {}); toast(T('מחובר ל-WitBox', 'Linked to WitBox')); await refresh(); renderMsgs(); }) }, T('כן, לחבר', 'Yes, connect')),
      h('button', { class: 'btn', onclick: guard(async () => { await api('/api/witbox/decline', { serverId: w.found.serverId }); await refresh(); renderMsgs(); }) }, T('לא', 'No')))));
}

// ---- the conversation ---------------------------------------------------------------------------------------------------------------------
let msgsEl, innerEl, statusEl, headEl, ta, sendBtn, micBtn, liveEl = null;
const atBottom = () => !msgsEl || msgsEl.scrollHeight - msgsEl.scrollTop - msgsEl.clientHeight < 120;
const toBottom = () => { if (msgsEl) msgsEl.scrollTop = msgsEl.scrollHeight; };

function toolRow(t, res) {
  const def = TOOL[t.name], what = toolWhat(t), row = h('button', { class: 'tool' + (res ? (res.isError ? ' err' : '') : ' run'), title: t.name },
    h('span', { class: 'ic' }, icon(res ? (res.isError ? 'x' : def?.[2] || 'check') : 'refresh', 15)), h('span', { class: 'lbl' }, (def ? T(def[0], def[1]) : t.name) + (what ? ' · ' : ''), what && h('span', { dir: 'auto', style: { opacity: 0.75 } }, what)));
  let detail = null;
  row.onclick = () => { if (detail) { detail.remove(); detail = null; return; } detail = h('div', { class: 'tooldetail' }, JSON.stringify(t.input, null, 1) + (res ? '\n\n' + res.text : '')); row.after(detail); };
  return row;
}
function renderMsgs() {
  if (!innerEl) return; const st = V.st, stick = atBottom(), kids = [];
  const results = new Map(V.items.filter((i) => i.kind === 'tool_result').map((i) => [i.id, i]));
  let group = null;
  for (const m of V.items) {
    if (m.kind === 'tool') { if (!group) { group = h('div', { class: 'toolgroup' }); kids.push(h('div', { class: 'msg bot' }, group)); } group.append(toolRow(m, results.get(m.id))); continue; }
    if (m.kind === 'tool_result') continue;
    group = null;
    if (m.kind === 'user') kids.push(h('div', { class: 'msg user' }, m.source === 'peer' && h('div', { class: 'from' }, T('ממכשיר אחר', 'from another device')), m.source === 'routine' && h('div', { class: 'from' }, T('משימה מתוזמנת', 'scheduled task')), h('div', { class: 'bubble', dir: 'auto' }, m.text)));
    else if (m.kind === 'assistant') kids.push(h('div', { class: 'msg bot' }, h('div', { class: 'bubble' }, mdEl(m.text))));
    else if (m.kind === 'error') kids.push(h('div', { class: 'msg bot' }, h('div', { class: 'err' }, m.text)));
  }
  if (!V.items.length && !st.approvals.length) kids.push(h('div', { class: 'empty' }, avatar(me(), 'lg'), h('h2', { style: { margin: '0 0 6px', color: 'var(--tx)' } }, st.config.device.name),
    h('div', {}, st.config.accounts.length ? T('אפשר לכתוב או לדבר. אני עובד ישר על המחשב הזה.', 'Type or speak. I work directly on this computer.') : T('כדי להתחיל מחברים חשבון של מודל.', 'To begin, connect a model account.')),
    !st.config.accounts.length && h('div', { class: 'chips' }, h('button', { class: 'btn acc', onclick: () => openSettings('models') }, T('חיבור חשבון', 'Connect an account')))));
  liveEl = V.running ? h('div', { class: 'msg bot' }, h('div', { class: 'bubble' }, V.live ? plainEl(V.live) : h('span', { class: 'typing' }, h('i'), h('i'), h('i')))) : null;
  if (liveEl) kids.push(liveEl);
  const offer = witboxOffer(); if (offer) kids.push(offer);
  for (const a of st.approvals) kids.push(approvalCard(a));
  innerEl.replaceChildren(...kids);
  if (stick) toBottom();
  renderStatus();
}
function renderStatus() {
  if (!statusEl) return; const st = V.st, wait = st.approvals.length > 0;
  const text = wait ? T('מחכה לאישור שלך', 'Waiting for your approval') : V.running ? (V.status === 'thinking' ? T('חושב…', 'Thinking…') : V.status === 'switching' ? T('עובר למודל אחר…', 'Switching to another model…') : V.status === 'tool' ? T('עובד…', 'Working…') : T('כותב…', 'Writing…')) : '';
  statusEl.replaceChildren(...(text ? [h('span', { class: 'sp' }), text, V.model && !wait && h('span', { class: 'tiny', dir: 'ltr' }, '· ' + V.model)] : []));
  if (sendBtn) { sendBtn.classList.toggle('stop', V.running); sendBtn.replaceChildren(icon(V.running ? 'stop' : 'send')); sendBtn.title = V.running ? T('עצור', 'Stop') : T('שלח', 'Send'); }
  renderHead();
}
function faceStatus() { return V.st.approvals.length ? 'waiting' : V.running ? (V.status === 'thinking' ? 'thinking' : 'working') : ''; }
function renderHead() {
  if (!headEl) return; const st = V.st, p = st.config.provider, auto = st.models.mode === 'auto' && st.models.pool.length > 1;
  const sub = !st.config.accounts.length ? T('לא מחובר מודל', 'No model connected') : auto ? T('בחירת מודל אוטומטית', 'Automatic model choice') + (V.model ? ' · ' + V.model.split(' · ').pop() : '') : `${p?.name || ''} · ${p?.model || ''}`;
  const ttl = h('div', { class: 'ttl', style: { textAlign: S.lang === 'en' ? 'left' : 'right' } }, h('b', { dir: 'auto' }, st.config.device.name), h('small', { dir: 'auto' }, sub));
  const face = avatar(me(), 'sm', faceStatus());
  const left = V.view === 'mini' ? [ibtn('x', T('סגור', 'Close'), () => shell?.send('mini-close'), 'gear'), ibtn('expand', T('פתח את החלון המלא', 'Open the full window'), () => shell?.send('open-main'), 'gear')]
    : [ibtn('gear', T('הגדרות', 'Settings'), () => openSettings(), 'gear')];
  headEl.replaceChildren(...left, ...(S.lang === 'en' ? [face, ttl] : [ttl, face]));
}

async function loadConv() {
  V.conv = convNow();
  if (!V.conv) { V.items = []; V.running = false; return; }
  const c = await api('/api/conversation?id=' + encodeURIComponent(V.conv)).catch(() => null);
  V.items = c?.items || []; V.running = !!c?.running; V.live = '';
}
let sent = null; // the message this window has just sent (it is already on the screen when the agent echoes it)
let turnWait = null; // resolves when the turn the voice sent is done
async function sendMsg(text, source = 'chat') {
  text = String(text || '').trim(); if (!text) return;
  if (V.running) { toast(T('הסוכן עדיין עובד על ההודעה הקודמת', 'The agent is still working on the previous message')); return; }
  V.running = true; V.live = ''; V.status = 'thinking';
  const mine = { kind: 'user', text, source }; V.items.push(mine); sent = text; renderMsgs(); toBottom();
  try { const r = await api('/api/chat', { conv: V.conv, text, source, localOnly: !!V.st.config.ui.localOnly }); if (r.conv !== V.conv) setConv(r.conv); }
  catch (e) { V.running = false; sent = null; V.items = V.items.filter((i) => i !== mine); renderMsgs(); throw e; }
  renderMsgs(); toBottom();
  if (source === 'voice') await new Promise((res) => { turnWait = res; });
}
function onChat(conv, ev) {
  if (conv !== V.conv) { if (!V.conv && sent != null && ev.kind === 'user' && ev.text === sent) setConv(conv); else if (conv === convNow()) V.conv = conv; else return; }
  if (ev.kind === 'delta') { V.live += ev.text; V.status = 'writing'; if (liveEl) { const stick = atBottom(); liveEl.firstChild.replaceChildren(plainEl(V.live)); if (stick) toBottom(); if (statusEl && !statusEl.textContent.includes(T('כותב', 'Writing'))) renderStatus(); return; } }
  else if (ev.kind === 'status') { V.status = ev.text; return renderStatus(); }
  else if (ev.kind === 'model') { V.model = ev.text; return renderStatus(); }
  else if (ev.kind === 'assistant') { V.live = ''; V.items.push(ev); if (voice?.active) voice.say(ev.text); }
  else if (ev.kind === 'tool') { V.live = ''; V.status = 'tool'; V.items.push(ev); }
  else if (ev.kind === 'done') { V.running = false; V.live = ''; V.status = ''; if (turnWait) { const r = turnWait; turnWait = null; r(); } }
  else if (ev.kind === 'user') { V.running = true; if (sent != null && ev.text === sent) { sent = null; return; } V.items.push(ev); }
  else V.items.push(ev);
  renderMsgs();
}

// ---- a spoken conversation: WitBox's bar over the chat ---------------------------------------------------------------------------------------
let voice = null, vbar = null, vstate = 'off';
function voiceBar() {
  vbar?.remove(); vbar = null; if (!voice?.active || V.view === 'avatar') return;
  const cap = h('div', { class: 'vcap dim' }), orb = h('button', { class: 'orb ' + ({ listen: 'listen', hear: 'listen', think: 'think', speak: 'speak' }[vstate] || ''), title: T('דלג על ההקראה', 'Skip the reading'), onclick: () => voice.skip() });
  const label = { listen: T('מקשיב…', 'Listening…'), hear: T('שומע אותך…', 'Hearing you…'), think: T('חושב…', 'Thinking…'), speak: T('מדבר…', 'Speaking…') }[vstate] || '';
  const mute = h('button', { class: 'vb' + (voice.muted ? ' off' : ''), title: T('השתק מיקרופון', 'Mute the microphone'), onclick: () => { voice.mute(!voice.muted); voiceBar(); } }, icon(voice.muted ? 'micoff' : 'mic'));
  vbar = h('div', { class: 'voice vbar' }, h('div', { class: 'vpill' }, orb, h('div', { class: 'vname' }, voice.muted ? T('המיקרופון מושתק', 'The microphone is muted') : label), mute, h('button', { class: 'vb hang', title: T('סיום', 'End'), onclick: () => stopVoice() }, icon('hangup'))), cap);
  vbar._cap = cap; document.body.append(vbar);
}
function ensureVoice() {
  return voice ||= createVoice({
    send: (text) => sendMsg(text, 'voice').catch((e) => toast(e.message)), speakOn: () => V.st.config.voice.speak !== false,
    onState: (s) => { vstate = s; if (V.view === 'avatar') drawAvatar(); else voiceBar(); if (micBtn) micBtn.classList.toggle('on', s !== 'off'); shell?.send('voice-state', s); },
    onHeard: () => {}, onNote: (t) => toast(t, 7000),
  });
}
async function startVoice() {
  if (!V.st.voice.local) return toast(T('במחשב הזה אין מנוע לזיהוי דיבור. בהתקנה של Windows הוא מגיע עם התוכנה; ב-Linux מתקינים whisper.cpp ומודל.', 'There is no speech engine on this computer. The Windows installer brings it; on Linux install whisper.cpp and a model.'), 8000);
  if (!V.st.config.accounts.length) return toast(T('קודם מחברים חשבון של מודל בהגדרות', 'First connect a model account in Settings'));
  try { await ensureVoice().start(); } catch (e) { toast(T('אין גישה למיקרופון: ', 'No access to the microphone: ') + e.message, 6000); }
}
function stopVoice() { voice?.stop(); vstate = 'off'; voiceBar(); if (V.view === 'avatar') drawAvatar(); }
const toggleVoice = () => (voice?.active ? stopVoice() : startVoice());

// ---- the window ------------------------------------------------------------------------------------------------------------------------------
function buildChat() {
  const go = () => { if (V.running) return guard(() => api('/api/stop', { conv: V.conv }))(); const t = ta.value; ta.value = ''; ta.style.height = ''; guard(sendMsg)(t); };
  headEl = h('header', { class: 'head wm' });
  innerEl = h('div', { class: 'msgs-inner' }); msgsEl = h('div', { class: 'msgs', 'aria-live': 'polite' }, innerEl);
  statusEl = h('div', { class: 'statusline' });
  ta = h('textarea', { rows: 1, dir: 'auto', placeholder: T('מה לעשות?', 'What should I do?'), 'aria-label': T('הודעה', 'Message'),
    oninput: () => { ta.style.height = ''; ta.style.height = Math.min(180, ta.scrollHeight) + 'px'; },
    onkeydown: (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); go(); } } });
  micBtn = ibtn('mic', T('שיחה בקול', 'Talk'), guard(toggleVoice), 'mic');
  sendBtn = h('button', { class: 'iconbtn send', onclick: go }, icon('send'));
  app.replaceChildren(h('main', { class: 'main' }, headEl, msgsEl, statusEl, h('div', { class: 'composer' }, h('div', { class: 'cbox' }, ta, micBtn, sendBtn))));
  renderMsgs(); toBottom(); setTimeout(() => ta.focus(), 50);
}
function render() {
  const st = V.st; if (!st) return;
  if (!st.config.setupDone) { headEl = innerEl = msgsEl = statusEl = null; app.replaceChildren(h('main', { class: 'main' }, h('div', { class: 'scroll' }, setupView(async () => { await refresh(); await loadConv(); render(); if (!V.st.config.accounts.length) openSettings('models'); })))); return; }
  if (!innerEl) buildChat(); else renderMsgs();
}

// ---- the avatar on the screen, and its menu -------------------------------------------------------------------------------------------------------
let avaEl = null;
function drawAvatar() {
  if (!avaEl) return; const st = V.st, waiting = st.approvals.length;
  const vs = { listen: 'listen', hear: 'listen', think: 'think', speak: 'speak' }[vstate] || '';
  avaEl.className = 'ava ' + vs;
  avaEl.replaceChildren(avatar(me(), 'lg', vstate === 'think' ? 'thinking' : faceStatus() || undefined), h('i', { class: 'ring' }), waiting ? h('span', { class: 'badge' }, String(waiting)) : null);
  avaEl.title = st.config.device.name;
}
function avatarView() {
  document.documentElement.classList.add('bare');
  avaEl = h('div', { class: 'ava' }); app.replaceChildren(avaEl);
  // a press that moves is a drag of the little window; a press that does not opens the menu
  let down = null, dragging = false;
  avaEl.addEventListener('pointerdown', (e) => { if (e.button !== 0) return; down = { x: e.screenX, y: e.screenY }; dragging = false; avaEl.setPointerCapture(e.pointerId); });
  avaEl.addEventListener('pointermove', (e) => { if (!down || dragging) return; if (Math.hypot(e.screenX - down.x, e.screenY - down.y) > 4) { dragging = true; avaEl.classList.add('drag'); shell?.send('avatar-drag', true); } });
  const up = () => { if (!down) return; const was = dragging; down = null; dragging = false; avaEl.classList.remove('drag'); if (was) shell?.send('avatar-drag', false); else shell?.send('avatar-menu', { voice: !!voice?.active }); };
  avaEl.addEventListener('pointerup', up); avaEl.addEventListener('pointercancel', up);
  avaEl.addEventListener('contextmenu', (e) => { e.preventDefault(); shell?.send('avatar-menu', { voice: !!voice?.active }); });
  shell?.on((cmd) => { if (cmd === 'mic') guard(toggleVoice)(); });
  drawAvatar();
}
function menuView() {
  document.documentElement.classList.add('bare');
  const q = new URLSearchParams(location.search), talking = q.get('voice') === '1', pick = (what) => shell?.send('menu-pick', what);
  app.replaceChildren(h('div', { class: 'amenu' }, h('div', { class: 'vpill' },
    h('button', { class: 'vb ' + (talking ? 'hang' : 'acc'), title: talking ? T('סיום השיחה בקול', 'End the voice conversation') : T('מיקרופון: לדבר עם הסוכן', 'Microphone: talk to the agent'), onclick: () => pick('mic') }, icon(talking ? 'hangup' : 'mic')),
    h('button', { class: 'vb', title: T('צ׳אט', 'Chat'), onclick: () => pick('chat') }, icon('chat')),
    h('button', { class: 'vb', title: T('פתח את WitMesh', 'Open WitMesh'), onclick: () => pick('open') }, icon('expand')))));
  addEventListener('keydown', (e) => { if (e.key === 'Escape') pick('close'); });
}

// ---- events from the agent ------------------------------------------------------------------------------------------------------------------------
function listen() {
  const es = new EventSource('/api/events'); let t;
  const soon = () => { clearTimeout(t); t = setTimeout(guard(async () => {
    const before = V.st.config.setupDone; await refresh();
    if (V.view === 'avatar') return drawAvatar(); if (V.view === 'menu') return;
    if (before !== V.st.config.setupDone) return render();
    renderMsgs(); if (V.set) renderSettings(false);
  }), 150); };
  es.onmessage = (m) => { const e = JSON.parse(m.data);
    if (e.type === 'chat') { if (V.view === 'avatar') { if (e.conv === convNow() || e.conv === V.conv) { if (e.ev.kind === 'assistant' && voice?.active) voice.say(e.ev.text); if (e.ev.kind === 'done') { V.running = false; if (turnWait) { const r = turnWait; turnWait = null; r(); } } else if (e.ev.kind !== 'error') V.running = true; V.status = e.ev.kind === 'status' ? e.ev.text : V.status; drawAvatar(); } return; } return onChat(e.conv, e.ev); }
    if (e.type === 'notify' && V.view === 'main') toast(`${e.title}: ${e.body}`, 7000);
    if (e.type === 'totp-enroll' && V.view === 'main') openSettings('devices');
    soon(); };
  addEventListener('storage', (e) => { if (e.key === CONV && V.view !== 'avatar' && V.view !== 'menu') guard(async () => { await loadConv(); renderMsgs(); toBottom(); })(); });
}

applyPrefs();
await refresh();
if (V.view === 'menu') menuView();
else if (V.view === 'avatar') { V.conv = convNow(); avatarView(); listen(); }
else { if (V.view === 'mini') document.documentElement.classList.add('mini'); await loadConv(); render(); listen(); }
export { renderMsgs, loadConv, setConv, toBottom };
