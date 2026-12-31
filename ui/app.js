// WitMesh's window: the conversation with the agent on this computer, typed or spoken. Everything else (models,
// permissions, memory, tasks, devices, WitBox) is behind the small gear. The same page also draws the small windows of
// the program: the avatar on the screen (?view=avatar), its menu (?view=menu) and the chat next to it (?view=mini).
import { S, T, h, icon, ibtn, api, toast, avatar, mdEl, plainEl, applyPrefs, statusText } from './ui.js';
import { V, shell, guard, refresh, me, askAuth } from './base.js';
import { createVoice } from './voice.js';
import { face, braid } from './duet.js';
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
  computer_use: ['עובד על המסך', 'Working on the screen', 'monitor'],
  devices_list: ['המכשירים שלי', 'My devices', 'devices'], device_ask: ['מבקש ממכשיר אחר', 'Asking another device', 'devices'], bots_list: ['הבוטים ב-WitBox', 'The bots in WitBox', 'devices'], bot_ask: ['פונה לבוט ב-WitBox', 'Asking a bot in WitBox', 'devices'],
};
const toolWhat = (i) => { const a = i.input || {}; return String(a.task || a.path || a.command || a.url || a.query || a.target || a.name || a.key || a.text || '').replace(/\s+/g, ' ').slice(0, 90); };
const FX = { delete: ['מחיקה', 'delete'], send: ['שליחה', 'send'], pay: ['תשלום', 'payment'], install: ['התקנה', 'install'], system: ['הגדרות מערכת', 'system settings'], screen: ['שליטה בעכבר ובמקלדת', 'mouse and keyboard'], irreversible: ['אי אפשר לבטל', 'cannot be undone'], elevate: ['הרשאות מנהל', 'administrator'] };

// ---- approvals: shown in the conversation, answered only here ------------------------------------------------------------------------
const fx0 = (a) => a.effects || [];
function approvalCard(a) {
  const decide = (d, extra) => guard(async () => { await api('/api/approval', { id: a.id, decision: d, ...extra }); })();
  let title, body = [], allow = () => decide('allow'), yes = T('כן', 'Yes');
  if (a.kind === 'tool') { const t = TOOL[a.tool]; title = a.reason === 'leaves-device' ? T('משימה מקומית: לשלוח למכשיר אחר?', 'Local task: send it to another device?') : (a.effects || []).includes('screen') ? T('לעבוד על המסך בעכבר ובמקלדת?', 'Work on the screen with the mouse and keyboard?') : T('לאשר את הפעולה?', 'Allow this action?');
    const ins = Object.entries(a.input || {}).map(([k, v]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`).join('\n');
    body = [h('b', { dir: 'auto' }, a.summary || (t ? T(t[0], t[1]) : a.tool)),
      (fx0(a).length > 1 || a.source === 'peer' || a.source === 'routine') && h('span', {}, [...fx0(a).slice(1).map((f) => T(...(FX[f] || [f, f]))), a.source === 'peer' && T('ביקש: ', 'asked by: ') + a.peerName, a.source === 'routine' && T('משימה מתוזמנת', 'scheduled task')].filter(Boolean).join(' · ')),
      ins && !(a.summary && Object.values(a.input || {}).length === 1 && String(Object.values(a.input)[0]).startsWith(a.summary.slice(0, 80))) && h('pre', { dir: 'auto' }, ins)]; } // the arguments, unless they only say the same thing again
  else if (a.kind === 'cloud') { title = T('משימה מקומית: לשלוח למודל בענן?', 'Local task: send it to a cloud model?'); body = [h('b', { dir: 'auto', style: { whiteSpace: 'pre-line' } }, `${a.provider} · ${a.model}`), h('pre', {}, a.text)]; }
  else if (a.kind === 'pair') { title = T('מכשיר חדש מבקש להצטרף', 'A new device asks to join'); body = [h('b', { dir: 'auto', style: { whiteSpace: 'pre-line' } }, `${a.peerName} · ${a.os} · ${a.role} · ${a.deviceKind}\n` + T('מאותו חשבון Tailscale: ', 'Same Tailscale account: ') + a.tailscale + '\n' + T('מאשרים רק מכשיר שהתקנת עכשיו בעצמך.', 'Approve only a device you have just installed yourself.'))]; }
  else if (a.kind === 'peer-task') { title = (a.bot ? T('בוט ב-WitBox', 'A bot in WitBox') : a.peerName === 'WitBox' || a.via === 'witbox' ? 'WitBox' : T('מכשיר אחר', 'Another device')) + T(' מבקש עבודה כאן', ' asks for work here'); body = [a.peerName !== 'WitBox' && h('b', { dir: 'auto', style: { whiteSpace: 'pre-line' } }, a.peerName), h('pre', {}, a.text)]; }
  else if (a.kind === 'peer-approval') { title = T('אישור שינוי הרשאות במכשיר אחר', 'Approve a permission change on another device'); body = [h('b', { dir: 'auto', style: { whiteSpace: 'pre-line' } }, a.peerName), h('pre', {}, a.summary)]; }
  else if (a.kind === 'memory-release') { title = T('מידע מחוץ לתפקיד או רגיש: להעביר למכשיר הזה?', 'Outside this role or sensitive: bring it to this device?'); body = [h('b', { dir: 'auto', style: { whiteSpace: 'pre-line' } }, T('מ: ', 'From: ') + a.peerName), h('table', {}, a.items.map((i) => h('tr', {}, h('td', {}, h('code', {}, i.key)), h('td', {}, i.topics.join(', ')), h('td', {}, i.why === 'sensitive' ? T('רגיש', 'sensitive') : T('מחוץ לתפקיד', 'outside role')))))]; }
  else if (a.kind === 'witbox-settings') { // a change made in WitBox: confirmed here, with the same check as in Settings
    title = T('WitBox מבקש לשנות הגדרות במכשיר הזה', 'WitBox asks to change settings on this device'); yes = T('אשר ואמת', 'Confirm');
    body = [h('b', { dir: 'auto', style: { whiteSpace: 'pre-line' } }, permWords(a.changes) || a.summary), h('div', { class: 'tiny', style: { marginBottom: '8px' } }, T('השינוי ייכנס לתוקף רק אחרי אימות כאן, במחשב הזה.', 'The change takes effect only after you confirm it here, on this computer.'))];
    allow = async () => { const auth = await askAuth(T('אישור שינוי מ-WitBox', 'Confirm the change from WitBox'), { haveCode: a.hasCode }); if (!auth) return; if (V.st.manyDevices) toast(T('ממתין לאישור במכשיר אחר…', 'Waiting for a yes on another device…'), 20000); decide('allow', { auth }); };
  } else { title = a.kind; body = [h('pre', {}, JSON.stringify(a, null, 1))]; }
  // one question, in the same shape every time: what I stopped before, the question, what exactly, can it be undone, yes / no
  const fx = a.effects || [], tag = a.kind === 'tool' ? (fx[0] ? T(...(FX[fx[0]] || [fx[0], fx[0]])) : (TOOL[a.tool] ? T(TOOL[a.tool][0], TOOL[a.tool][1]) : a.tool)) : null;
  const eyebrow = a.kind === 'tool' ? T('עצרתי לפני הפעולה', 'I stopped before this action') : a.kind === 'cloud' ? T('עצרתי לפני השליחה לענן', 'I stopped before sending to the cloud') : T('מחכה לתשובה שלך', 'Waiting for your answer');
  const undo = fx.includes('irreversible') || fx.includes('send') || fx.includes('pay') ? T('אחרי הפעולה אי אפשר לבטל מכאן.', 'This cannot be undone from here.') : fx.includes('delete') ? T('מחיקה: בדוק מה נמחק לפני שמאשרים.', 'A deletion: check what is deleted before you allow it.') : '';
  return h('div', { class: 'msg bot' }, h('div', { class: 'ask duet pending' },
    h('div', { class: 'ask-eb' }, h('i'), eyebrow, tag && h('span', { class: 'tag' }, tag)),
    h('b', { class: 'ask-t' }, title),
    body.length ? h('div', { class: 'what' }, body) : null,
    undo && h('div', { class: 'undo' }, icon('alert', 15), undo),
    h('div', { class: 'ask-b' }, h('button', { class: 'yes', onclick: allow }, yes), h('button', { class: 'no', onclick: () => decide('deny') }, T('לא', 'No')),
      voice?.active && (a.kind === 'tool' || a.kind === 'cloud') && h('span', { class: 'say' }, T('או לענות בקול', 'or say it')))));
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
    h('span', { class: 'ic' }, icon(res ? (res.isError ? 'x' : def?.[2] || 'check') : 'refresh', 15)), h('span', { class: 'lbl' }, (def ? T(def[0], def[1]) : t.name) + (what ? ' · ' : '')), what && h('span', { class: 'what', dir: 'auto' }, what));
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
    if (m.kind === 'user') kids.push(h('div', { class: 'msg user' }, m.source === 'peer' && h('div', { class: 'from' }, m.bot ? T('מהבוט ', 'from the bot ') + m.bot + T(' ב-WitBox', ' in WitBox') : m.from === 'witbox' ? T('נכתב ב-WitBox', 'written in WitBox') : T('ממכשיר אחר', 'from another device')), m.source === 'routine' && h('div', { class: 'from' }, T('משימה מתוזמנת', 'scheduled task')), h('div', { class: 'bubble', dir: 'auto' }, m.text)));
    else if (m.kind === 'assistant') kids.push(h('div', { class: 'msg bot' }, h('div', { class: 'bubble' }, mdEl(m.text))));
    else if (m.kind === 'error') kids.push(h('div', { class: 'msg bot' }, h('div', { class: ['נעצר.', 'Stopped.'].includes(m.text) ? 'err soft' : 'err' }, m.text))); // a stop the user asked for is not a fault
  }
  if (!V.items.length && !st.approvals.length) kids.push(h('div', { class: 'empty' }, face('idle', 96), h('h2', { style: { margin: '0 0 6px', color: 'var(--tx)' } }, st.config.device.name),
    h('div', {}, st.config.accounts.length ? T('אפשר לכתוב או לדבר. אני עובד ישר על המחשב הזה.', 'Type or speak. I work directly on this computer.') : T('כדי להתחיל מחברים חשבון של מודל.', 'To begin, connect a model account.')),
    !st.config.accounts.length && h('div', { class: 'chips' }, h('button', { class: 'btn acc', onclick: () => openSettings('models') }, T('חיבור חשבון', 'Connect an account')))));
  liveEl = V.running && (V.live || (!V.answered && !st.approvals.length)) ? h('div', { class: 'msg bot' }, h('div', { class: 'bubble' }, V.live ? mdEl(V.live) : h('span', { class: 'typing' }, h('i'), h('i'), h('i')))) : null; // no waiting dots under an answer that is already there
  if (liveEl) kids.push(liveEl);
  const offer = witboxOffer(); if (offer) kids.push(offer);
  for (const a of st.approvals) kids.push(approvalCard(a));
  app.classList.toggle('waiting', st.approvals.length > 0); // the thread of actions stops, in amber, at the question
  innerEl.replaceChildren(...kids);
  if (stick) toBottom();
  renderStatus();
}
function renderStatus() {
  if (!statusEl) return; const st = V.st, wait = st.approvals.length > 0;
  const text = wait ? T('מחכה לאישור שלך', 'Waiting for your approval') : V.running ? (V.status === 'thinking' ? T('חושב…', 'Thinking…') : V.status === 'switching' ? T('עובר למודל אחר…', 'Switching to another model…') : V.status === 'tool' ? T('עובד…', 'Working…') : T('כותב…', 'Writing…')) : '';
  statusEl.replaceChildren(...(text ? [h('span', { class: 'sp' }), text, V.model && !wait && ' · ', V.model && !wait && h('span', { class: 'tiny', dir: 'ltr' }, V.model)] : []));
  if (sendBtn) { sendBtn.classList.toggle('stop', V.running); sendBtn.replaceChildren(icon(V.running ? 'stop' : 'send')); sendBtn.title = V.running ? T('עצור', 'Stop') : T('שלח', 'Send'); }
  renderHead();
}
/** What the face shows now: idle | listen | hear | think | work | speak | wait | muted. */
function faceState() { return V.st.approvals.length ? 'wait' : vstate !== 'off' ? (voice?.muted ? 'muted' : vstate) : V.running ? (V.status === 'thinking' ? 'think' : V.status === 'writing' ? 'speak' : 'work') : 'idle'; }
function faceStatus() { return V.st.approvals.length ? 'waiting' : V.running ? (V.status === 'thinking' ? 'thinking' : 'working') : ''; }
function renderHead() {
  if (!headEl) return; const st = V.st, p = st.config.provider, auto = st.models.mode === 'auto' && st.models.pool.length > 1;
  const sub = !st.config.accounts.length ? T('לא מחובר מודל', 'No model connected') : auto ? T('בחירת מודל אוטומטית', 'Automatic model choice') + (V.model ? ' · ' + V.model.split(' · ').pop() : '') : p?.plan ? `Using ChatGPT plan · ${p.model || ''}` : `${p?.name || ''} · ${p?.model || ''}`;
  const ttl = h('div', { class: 'ttl', style: { textAlign: S.lang === 'en' ? 'left' : 'right' } }, h('b', { dir: 'auto' }, st.config.device.name), h('small', { dir: 'auto', class: st.approvals.length ? 'waiting' : '' }, st.approvals.length ? T('מחכה לאישור שלך', 'Waiting for your approval') : sub));
  const waiting = st.approvals.length > 0, faceEl = h('span', { class: 'hf' }, face(faceState(), 42), h('i', { class: 'dot' + (waiting ? ' w' : st.config.accounts.length ? '' : ' off') }));
  const left = V.view === 'mini' ? [ibtn('x', T('סגור', 'Close'), () => shell?.send('mini-close'), 'gear'), ibtn('expand', T('פתח את החלון המלא', 'Open the full window'), () => shell?.send('open-main'), 'gear')]
    : [ibtn('gear', T('הגדרות', 'Settings'), () => openSettings(), 'gear')];
  headEl.replaceChildren(...left, ...(S.lang === 'en' ? [faceEl, ttl] : [ttl, faceEl]));
}

async function loadConv() {
  V.conv = convNow();
  if (!V.conv) { V.items = []; V.running = false; return; }
  const c = await api('/api/conversation?id=' + encodeURIComponent(V.conv)).catch(() => null);
  V.items = c?.items || []; V.running = !!c?.running; V.live = '';
}
let sent = null; // the message this window has just sent (it is already on the screen when the agent echoes it)
async function sendMsg(text, source = 'chat') {
  text = String(text || '').trim(); if (!text) return;
  if (V.running) { toast(T('הסוכן עדיין עובד על ההודעה הקודמת', 'The agent is still working on the previous message')); return; }
  V.running = true; V.live = ''; V.answered = false; V.status = 'thinking';
  const mine = { kind: 'user', text, source }; V.items.push(mine); sent = text; renderMsgs(); toBottom();
  try { const r = await api('/api/chat', { conv: V.conv, text, source, localOnly: !!V.st.config.ui.localOnly }); if (r.conv !== V.conv) setConv(r.conv); }
  catch (e) { V.running = false; sent = null; V.items = V.items.filter((i) => i !== mine); renderMsgs(); throw e; }
  renderMsgs(); toBottom();
}
const WB = 'peer_witbox'; // the one conversation with the WitBox server: the same one as the bot's chat there
// Streamed text is drawn at most once per frame: a model sends many small pieces, and drawing the whole answer again
// for each one made a long answer slower the longer it got.
let livePending = false;
function drawLive() {
  if (livePending) return; livePending = true;
  const draw = () => { livePending = false; if (!liveEl || !V.live) return; const stick = atBottom(); liveEl.firstChild.replaceChildren(mdEl(V.live)); if (stick) toBottom(); };
  if (document.hidden) setTimeout(draw, 120); else requestAnimationFrame(draw);
}
function onChat(conv, ev) {
  if (ev.kind === 'reload') { if (conv === V.conv) guard(async () => { await loadConv(); renderMsgs(); toBottom(); })(); return; } // it changed from outside (said in WitBox, or emptied there)
  // a message written in WitBox: shown here at once when no other conversation is open; otherwise the user is told where it is
  if (conv === WB && conv !== V.conv && ev.kind === 'user' && ev.from === 'witbox' && V.view === 'main') {
    if (!V.conv && !V.running && sent == null) { setConv(conv); guard(async () => { await loadConv(); renderMsgs(); toBottom(); })(); }
    else toast(T('הודעה חדשה בשיחה עם WitBox. פותחים אותה בהגדרות › שיחות.', 'A new message in the conversation with WitBox. Open it in Settings › Conversations.'), 6000);
    return;
  }
  if (conv !== V.conv) { if (!V.conv && sent != null && ev.kind === 'user' && ev.text === sent) setConv(conv); else if (conv === convNow()) V.conv = conv; else return; }
  if (ev.kind === 'delta') { if (voice?.active) voice.feed(ev.text); V.live += ev.text; V.status = 'writing'; if (liveEl) { drawLive(); if (statusEl && !statusEl.textContent.includes(T('כותב', 'Writing'))) renderStatus(); return; } }
  else if (ev.kind === 'status') { V.status = ev.text; return renderStatus(); }
  else if (ev.kind === 'model') { V.model = ev.text; return renderStatus(); }
  else if (ev.kind === 'assistant') { V.live = ''; V.answered = true; V.items.push(ev); if (voice?.active) voice.endFeed(ev.text); }
  else if (ev.kind === 'tool') { V.live = ''; V.answered = false; V.status = 'tool'; V.items.push(ev); }
  else if (ev.kind === 'done') { V.running = false; V.live = ''; V.status = ''; voice?.turnEnd(); }
  else if (ev.kind === 'user') { V.running = true; if (sent != null && ev.text === sent) { sent = null; return; } V.items.push(ev); }
  else V.items.push(ev);
  renderMsgs();
}

// ---- a spoken conversation: WitBox's bar over the chat ---------------------------------------------------------------------------------------
let voice = null, vbar = null, vstate = 'off', heardText = '', capT = null;
let saidText = '', slim = false, stageBraid = '';
function voiceBar() {
  const on = !!voice?.active && V.view !== 'avatar';
  app.classList.toggle('voiceon', on); app.classList.toggle('slim', on && slim);
  if (!on) { vbar?.remove(); vbar = null; return; }
  const st = faceState(), mine = st === 'hear' || st === 'listen' || st === 'muted', waiting = st === 'wait';
  const label = { listen: T('מקשיב', 'Listening'), hear: T('שומע אותך', 'Hearing you'), think: T('חושב', 'Thinking'), work: T('עובד', 'Working'), speak: T('עונה · אפשר לקטוע בכל רגע', 'Answering · cut in any time'), wait: T('מחכה לאישור שלך · אפשר לענות כן או לא', 'Waiting for your approval · say yes or no'), muted: T('המיקרופון מושתק', 'The microphone is muted'), idle: T('מקשיב', 'Listening') }[st];
  const text = mine ? heardText : waiting ? '' : saidText, hint = st === 'listen' && !heardText ? T('אפשר לדבר', 'Go ahead, I am listening') : '';
  const cap = h('div', { class: 'cap' }, h('small', {}, h('i', { class: 'k ' + (waiting ? 'w' : mine ? 'y' : 'a') }), label), h('p', { dir: 'auto', class: text ? '' : 'soft' }, text || hint));
  const b = braid(st, 420, 86); stageBraid = st;
  const btn = (cls, ic, label2, f) => h('button', { class: 'cb ' + cls, title: label2, onclick: f }, icon(ic, 22), h('span', {}, label2));
  const el = h('div', { class: 'stage ' + (mine ? 'you' : 'agent') + (slim ? ' slim' : '') }, cap, b,
    h('button', { class: 'orb', title: T('דלג על ההקראה', 'Skip the reading'), onclick: () => voice.skip() }, face(st, 132)),
    h('div', { class: 'ctl' }, btn(voice.muted ? 'off' : '', voice.muted ? 'micoff' : 'mic', voice.muted ? T('בטל השתקה', 'Unmute') : T('השתקה', 'Mute'), () => { voice.mute(!voice.muted); voiceBar(); renderHead(); }),
      btn('end', 'hangup', T('ניתוק', 'End'), () => stopVoice()),
      btn('', slim ? 'expand' : 'keyboard', slim ? T('לבמה', 'Stage') : T('להקלדה', 'Type'), () => { slim = !slim; voiceBar(); if (slim) ta?.focus(); toBottom(); })));
  el._cap = cap.lastChild;
  if (vbar) vbar.replaceWith(el); else (document.querySelector('.composer') || statusEl)?.before(el);
  vbar = el;
}
function ensureVoice() {
  return voice ||= createVoice({
    send: (text) => sendMsg(text, 'voice').catch((e) => toast(e.message)), intercept: spokenAnswer, speakOn: () => V.st.config.voice.speak !== false, lang: () => S.lang,
    working: () => V.running, waiting: () => V.st.approvals.length > 0, neural: () => (V.st.voice?.voices?.length || 0) > 0, rate: () => Number(V.st.voice?.rate) || 1, stopTask: async () => { try { await api('/api/stop', { conv: V.conv || convNow() }); } catch {} for (let i = 0; i < 40 && V.running; i++) await new Promise((r) => setTimeout(r, 50)); },
    onState: (s) => { vstate = s; if (s === 'hear') heardText = ''; if (s === 'hear' || s === 'listen') saidText = ''; if (s === 'off') { heardText = saidText = ''; slim = false; } renderHead(); if (V.view === 'avatar') drawAvatar(); else voiceBar(); if (micBtn) micBtn.classList.toggle('on', s !== 'off'); shell?.send('voice-state', s); },
    onHeard: (t) => { heardText = t; if (V.view !== 'avatar') voiceBar(); },
    onSay: (t) => { saidText = t; if (V.view !== 'avatar') voiceBar(); },
    onLevel: (l) => { (vbar || avaEl)?.style.setProperty('--lvl', l.toFixed(2)); }, onNote: (t) => toast(t, 7000),
  });
}
// A question the agent asks before an action ("allow this?") can be answered aloud, as on WitBox Live's bar. Only for
// an action of the agent itself: joining a device, permissions and changes from WitBox are answered on the screen.
const YES = ['כן', 'מאשר', 'מאשרת', 'בטח', 'אשר', 'תאשר', 'yes', 'ok', 'okay', 'sure', 'allow'], NO = ['לא', 'no', 'אל', 'בטל', 'עצור', 'stop', 'cancel', 'deny'];
let lastAsked = '';
async function spokenAnswer(text) {
  const a = V.st.approvals.find((x) => x.id === lastAsked); if (!a) return false;
  const w = String(text).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean); if (!w.length || w.length > 3) return false;
  const yes = w.some((x) => YES.includes(x)), no = w.some((x) => NO.includes(x)); if (yes === no) return false; // neither, or both: not an answer
  try { await api('/api/approval', { id: a.id, decision: yes ? 'allow' : 'deny' }); } catch (e) { toast(e.message); }
  lastAsked = ''; return true;
}
const asked = new Set();
/** In a voice conversation a new question is also said aloud. */
function sayApprovals() {
  if (!voice?.active) return;
  for (const a of V.st.approvals) {
    if (asked.has(a.id) || !(a.kind === 'tool' || a.kind === 'cloud') || a.conv !== V.conv || (a.source && !['chat', 'voice'].includes(a.source))) continue; asked.add(a.id); lastAsked = a.id; // only a question of this conversation, asked of the person talking
    const t = TOOL[a.tool], what = a.kind === 'cloud' ? T('לשלוח את המשימה למודל בענן', 'send this task to a cloud model') : (t ? T(t[0], t[1]) : a.tool) + (a.summary ? ': ' + String(a.summary).slice(0, 140) : '');
    voice.say(T('לאשר? ', 'Shall I go ahead? ') + what + T('. אפשר לענות כן או לא.', '. Say yes or no.'));
  }
}
async function startVoice() {
  if (!V.st.voice.local && S.android) return toast(T('זיהוי הדיבור של הטלפון לא זמין כאן. לשיחה קולית צריך אנדרואיד 13 ומעלה ושירות זיהוי דיבור מותקן (למשל של Google).', "The phone's speech recognition is not available here. A voice conversation needs Android 13 or newer and a speech recognition service (for example Google's)."), 9000);
  if (!V.st.voice.local) return toast(T('במחשב הזה אין מנוע לזיהוי דיבור. בהתקנה של Windows הוא מגיע עם התוכנה; ב-Linux מתקינים whisper.cpp ומודל.', 'There is no speech engine on this computer. The Windows installer brings it; on Linux install whisper.cpp and a model.'), 8000);
  if (!V.st.config.accounts.length) return toast(T('קודם מחברים חשבון של מודל בהגדרות', 'First connect a model account in Settings'));
  try { await ensureVoice().start(); if (V.view !== 'avatar') toBottom(); } catch (e) { toast(T('אין גישה למיקרופון: ', 'No access to the microphone: ') + e.message, 6000); }
}
function stopVoice() { voice?.stop(); vstate = 'off'; voiceBar(); if (V.view === 'avatar') drawAvatar(); }
const toggleVoice = () => (voice?.active ? stopVoice() : startVoice());

// ---- the window ------------------------------------------------------------------------------------------------------------------------------
function buildChat() {
  const go = () => { if (V.running) return guard(async () => { const r = await api('/api/stop', { conv: V.conv }); if (r && r.ok === false) { V.running = false; V.live = ''; V.status = ''; render(); } })(); const t = ta.value; ta.value = ''; ta.style.height = ''; taDir(); try { sessionStorage.removeItem('wm.draft'); } catch {} guard(sendMsg)(t); };
  headEl = h('header', { class: 'head wm' });
  innerEl = h('div', { class: 'msgs-inner' }); msgsEl = h('div', { class: 'msgs', 'aria-live': 'polite' }, innerEl);
  statusEl = h('div', { class: 'statusline' });
  // an empty field takes the interface's direction (so the Hebrew placeholder sits right); what is typed sets its own
  const taDir = () => { ta.dir = ta.value ? 'auto' : S.lang === 'en' ? 'ltr' : 'rtl'; };
  ta = h('textarea', { rows: 1, placeholder: T('מה לעשות?', 'What should I do?'), 'aria-label': T('הודעה', 'Message'),
    oninput: () => { taDir(); ta.style.height = ''; ta.style.height = Math.min(180, ta.scrollHeight) + 'px'; try { sessionStorage.setItem('wm.draft', ta.value); } catch {} },
    onkeydown: (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); go(); } } });
  try { ta.value = sessionStorage.getItem('wm.draft') || ''; } catch {} taDir(); // what was being typed survives a reload of the window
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
  avaEl.className = 'ava';
  avaEl.replaceChildren(face(faceState(), 78, { badge: waiting }));
  avaEl.title = st.config.device.name + (waiting ? ' · ' + T('מחכה לאישור שלך', 'waiting for your approval') : '');
}
function avatarView() {
  document.documentElement.classList.add('bare');
  avaEl = h('div', { class: 'ava' }); app.replaceChildren(avaEl);
  // a press that moves is a drag of the little window; a press that does not opens the menu
  let down = null, dragging = false;
  avaEl.addEventListener('pointerdown', (e) => { if (e.button !== 0) return; down = { x: e.screenX, y: e.screenY, cx: e.clientX, cy: e.clientY }; dragging = false; avaEl.setPointerCapture(e.pointerId); });
  avaEl.addEventListener('pointermove', (e) => { if (!down || dragging) return; if (Math.hypot(e.screenX - down.x, e.screenY - down.y) > 4) { dragging = true; avaEl.classList.add('drag'); shell?.send('avatar-drag', { x: down.cx, y: down.cy }); } });
  const up = () => { if (!down) return; const was = dragging; down = null; dragging = false; avaEl.classList.remove('drag'); if (was) shell?.send('avatar-drag', false); else shell?.send('avatar-menu', { voice: !!voice?.active }); };
  avaEl.addEventListener('pointerup', up); avaEl.addEventListener('pointercancel', up);
  avaEl.addEventListener('contextmenu', (e) => { e.preventDefault(); shell?.send('avatar-menu', { voice: !!voice?.active }); });
  shell?.on((cmd) => { if (cmd === 'mic') guard(toggleVoice)(); });
  drawAvatar();
}
function menuView() {
  document.documentElement.classList.add('bare');
  const q = new URLSearchParams(location.search), talking = q.get('voice') === '1', pick = (what) => shell?.send('menu-pick', what);
  const item = (cls, ic, label, what) => h('button', { class: cls, onclick: () => pick(what) }, h('i', {}, icon(ic, 22)), label);
  app.replaceChildren(h('div', { class: 'amenu' }, h('div', { class: 'bub' },
    item(talking ? 'end' : 'hot', talking ? 'hangup' : 'mic', talking ? T('סיום שיחה', 'End call') : T('שיחה קולית', 'Talk'), 'mic'),
    item('', 'chat', T('צ׳אט קטן', 'Small chat'), 'chat'),
    item('', 'expand', T('חלון מלא', 'Full window'), 'open'))));
  addEventListener('keydown', (e) => { if (e.key === 'Escape') pick('close'); });
}

// ---- events from the agent ------------------------------------------------------------------------------------------------------------------------
function listen() {
  const es = new EventSource('/api/events'); let t;
  const soon = () => { clearTimeout(t); t = setTimeout(guard(async () => {
    const before = V.st.config.setupDone; await refresh();
    sayApprovals();
    if (V.view === 'avatar') return drawAvatar(); if (V.view === 'menu') return;
    if (before !== V.st.config.setupDone) return render();
    renderMsgs(); if (V.set) renderSettings(false);
  }), 150); };
  let opened = false; // the line came back after a break: what happened meanwhile (a turn that ended) is read again
  es.onopen = () => { if (!opened) { opened = true; return; } guard(async () => { await refresh(); if (V.view === 'avatar') { const c = await api('/api/conversation?id=' + encodeURIComponent(V.conv = convNow())).catch(() => null); V.running = !!c?.running; drawAvatar(); } else { await loadConv(); render(); } if (!V.running) voice?.turnEnd(); })(); };
  es.onmessage = (m) => { const e = JSON.parse(m.data);
    if (e.type === 'live') { shell?.send('live', !!e.on); return; } // the agent works on the screen: WitMesh's own windows step aside for that time
    if (e.type === 'chat') { if (V.view === 'avatar') { if (e.ev.kind === 'reload') return; if (e.conv === (V.conv = convNow())) { if (e.ev.kind === 'delta' && voice?.active) voice.feed(e.ev.text); if (e.ev.kind === 'assistant' && voice?.active) voice.endFeed(e.ev.text); if (e.ev.kind === 'done') { V.running = false; voice?.turnEnd(); } else if (e.ev.kind !== 'error') V.running = true; V.status = e.ev.kind === 'status' ? e.ev.text : V.status; drawAvatar(); } return; } return onChat(e.conv, e.ev); }
    if (e.type === 'notify' && V.view === 'main') toast(`${e.title}: ${e.body}`, 7000);
    if (e.type === 'totp-enroll' && V.view === 'main') openSettings('devices');
    soon(); };
  addEventListener('storage', (e) => { if (e.key === CONV && V.view !== 'avatar' && V.view !== 'menu') guard(async () => { await loadConv(); renderMsgs(); toBottom(); })(); });
}

applyPrefs();
addEventListener('storage', (e) => { if (e.key === 'wmTheme') applyPrefs(); }); // a theme chosen in one window colours the others at once
await refresh();
if (V.view === 'menu') menuView();
else if (V.view === 'avatar') { V.conv = convNow(); avatarView(); listen(); }
else { if (V.view === 'mini') document.documentElement.classList.add('mini'); await loadConv(); render(); listen(); }
export { renderMsgs, loadConv, setConv, toBottom };
