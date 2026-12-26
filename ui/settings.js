// Everything that is not the conversation: opened by the gear, laid out like WitBox's settings (a list of sections, and
// the section next to it; in a narrow window the list first, then the section).
import { S, T, h, icon, ibtn, api, toast, modal, avatar, confirmDlg, promptDlg, popMenu, applyPrefs, setSwitch } from './ui.js';
import { face, braid, THEMES, themeNow, setTheme } from './duet.js';
import { V, shell, guard, refresh, when, me, withAuth } from './base.js';
import { qrMatrix } from './qr.js';
import { renderMsgs, loadConv, setConv, toBottom } from './app.js';

let root = null, cat = null, data = { memory: null, routines: [], convs: [] }, draft = null, shellPrefs = null, totpInfo = null, filter = {};
const CATS = () => [['chats', 'chat', T('שיחות', 'Conversations')], ['models', 'spark', T('מודלים וחשבונות', 'Models and accounts')], ['perms', 'shield', T('הרשאות', 'Permissions')], ['memory', 'brain', T('זיכרון', 'Memory')],
  ['tasks', 'clock', T('משימות מתוזמנות', 'Scheduled tasks')], ['devices', 'devices', T('מכשירים', 'Devices')], ...(S.android ? [['phone', 'devices', T('הטלפון הזה', 'This phone')]] : []), ['witbox', 'plug', 'WitBox'], ['general', 'gear', T('כללי', 'General')]];
const wide = () => innerWidth > 820;
const sw = (on, onclick, label) => setSwitch(h('button', { class: 'sw', role: 'switch', 'aria-label': label, onclick }), on);
const seg = (opts, val, pick, cls = '') => h('div', { class: 'seg ' + cls }, opts.map(([v, l, dis]) => h('button', { class: v === val ? 'on' : '', disabled: !!dis, onclick: () => pick(v) }, l)));
const group = (...rows) => h('div', { class: 'sgroup' }, rows);
const row = (title, sub, ...right) => h('div', { class: 'srow' }, h('div', { class: 'grow' }, h('div', {}, title), sub && h('div', { class: 'tiny' }, sub)), right);
const act = (fn) => guard(async (...a) => { await fn(...a); await refresh(); await load(); renderSettings(true); renderMsgs(); });

async function load() {
  if (cat === 'memory') data.memory = await api('/api/memory');
  if (cat === 'models' && V.st.config.accounts.some((a) => a.cli) && !quotas) api('/api/provider/quotas').then((q) => { quotas = q; if (cat === 'models') renderSettings(); }).catch(() => {});
  if (cat === 'phone') phoneSt = await api('/api/android/state').catch(() => null);
  if (cat === 'tasks') data.routines = (await api('/api/routines')).list;
  if (cat === 'chats') data.convs = (await api('/api/conversations')).list;
  if (cat === 'general' && shell && !shellPrefs) shellPrefs = await shell.invoke('prefs').catch(() => null);
}
export async function openSettings(to) {
  cat = to || (wide() ? 'models' : null); V.set = true; draft = null;
  await guard(load)(); renderSettings(true);
}
function close() { V.set = null; root?.remove(); root = null; draft = null; }
export function renderSettings(force) {
  if (!V.set) return;
  // a refresh that arrives while the user is typing or has unsaved choices must not wipe them
  if (!force && (document.activeElement?.closest?.('#set input, #set textarea, #set select') || draft?.dirty)) return;
  const st = V.st, cats = CATS(), cur = cats.find((c) => c[0] === cat);
  const scroll = root?.querySelector('.scontent')?.scrollTop || 0;
  const head = h('header', { class: 'head' }, ibtn('back', T('חזרה', 'Back'), () => { if (cat && !wide()) { cat = null; draft = null; renderSettings(true); } else close(); }, 'back'),
    h('div', { class: 'ttl' }, h('b', {}, !wide() && cur ? cur[2] : T('הגדרות', 'Settings')), h('small', {}, st.config.device.name)), ibtn('x', T('סגור', 'Close'), close));
  // every row says where things stand now
  const MODE = { basic: T('בסיסיות', 'Basic'), full: T('מלאות', 'Full'), custom: T('לפי בחירת המשתמש', 'Custom') }, pool = st.models?.pool?.length || 0;
  const hint = (id) => ({ chats: T('השיחות עם הסוכן', 'Your conversations with the agent'),
    models: !st.config.accounts.length ? T('לא מחובר חשבון', 'No account connected') : (st.models.mode === 'auto' ? T('אוטומטי', 'Automatic') : T('ידני', 'Manual')) + ' · ' + pool + T(' מודלים דלוקים', ' models on'),
    perms: MODE[st.config.permissions.mode] || '', memory: st.conflicts.length ? st.conflicts.length + T(' סתירות מחכות להכרעה', ' contradictions wait for you') : T('מה שהסוכן זוכר', 'What the agent remembers'),
    tasks: T('דברים שהסוכן עושה בזמן שנקבע', 'Things the agent does at set times'), devices: st.manyDevices ? T('המחשב הזה ומכשירים נוספים', 'This computer and more devices') : T('רק המחשב הזה', 'Only this computer'),
    phone: T('מה שאנדרואיד מרשה לסוכן', 'What Android lets the agent do'), witbox: st.witbox?.linked ? T('מחובר', 'Linked') : T('לא מחובר', 'Not linked'), general: T('שפה, ערכת צבעים, קול', 'Language, colour theme, voice') }[id] || '');
  const nav = h('nav', { class: 'snav' }, cats.map(([id, ic, label]) => h('button', { class: id === cat ? 'on' : '', onclick: guard(async () => { cat = id; draft = null; await load(); renderSettings(true); }) }, h('span', { class: 'mi' }, icon(ic, 19)), h('span', { class: 'lt' }, h('b', {}, label), h('small', {}, hint(id))), icon(S.lang === 'en' ? 'fwd' : 'back', 16),
    id === 'memory' && st.conflicts.length ? h('span', { class: 'badge', style: { marginInlineStart: 'auto' } }, String(st.conflicts.length)) : null)));
  const content = h('div', { class: 'scontent' }, cat ? ({ chats, models, perms, memory, tasks, devices, phone, witbox, general }[cat])() : null);
  const next = h('div', { id: 'set' }, head, h('div', { class: 'settings' + (cat ? ' has-cat' : '') }, nav, content));
  if (root) root.replaceWith(next); else document.body.append(next);
  root = next; content.scrollTop = scroll;
}

// ---- conversations ---------------------------------------------------------------------------------------------------------------
function chats() {
  const open = (id) => guard(async () => { setConv(id); await loadConv(); close(); renderMsgs(); toBottom(); })();
  // the conversation with WitBox is the user's own (the same one as the bot's chat there): first in the list, under its name
  const WB = 'peer_witbox', wb = data.convs.filter((c) => c.id === WB).map((c) => ({ ...c, title: T('השיחה עם WitBox', 'The conversation with WitBox') }));
  const mine = [...wb, ...data.convs.filter((c) => !/^(routine_|peer_)/.test(c.id))], other = data.convs.filter((c) => /^(routine_|peer_)/.test(c.id) && c.id !== WB);
  const item = (c) => h('div', { class: 'srow' }, h('button', { class: 'grow', style: { textAlign: 'start' }, onclick: () => open(c.id) }, h('div', { dir: 'auto', style: { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } }, c.title), h('div', { class: 'tiny' }, when(c.at) + (c.id === V.conv ? ' · ' + T('פתוחה עכשיו', 'open now') : ''))),
    ibtn('trash', T('מחק', 'Delete'), async () => { if (!await confirmDlg(T('למחוק את השיחה?', 'Delete this conversation?'), T('מחק', 'Delete'), true)) return; await act(async () => { await api('/api/conversation/delete', { id: c.id }); if (c.id === V.conv) { setConv(null); await loadConv(); } })(); }));
  return [h('h2', {}, T('שיחות', 'Conversations')),
    h('button', { class: 'btn acc', style: { marginBottom: '14px' }, onclick: () => open(null) }, icon('plus'), T('שיחה חדשה', 'New conversation')),
    mine.length ? group(mine.map(item)) : h('p', { class: 'lead' }, T('עדיין אין שיחות.', 'No conversations yet.')),
    other.length ? [h('div', { class: 'sgt' }, T('משימות מתוזמנות ועבודה ממכשירים אחרים', 'Scheduled tasks and work from other devices')), group(other.map(item))] : null];
}

// ---- models and accounts ----------------------------------------------------------------------------------------------------------------
// The list of providers and their options is WitBox's: API keys, local servers, a custom endpoint, and subscriptions that
// run through the vendor's own program on this computer (Claude Code, Codex, Grok Build, Antigravity).
const LEVEL = () => ({ 1: T('מהיר', 'fast'), 2: T('רגיל', 'standard'), 3: T('חזק', 'strong'), 4: T('החזק ביותר', 'strongest') });
const EFFORT = () => [['auto', T('אוטומטית', 'Automatic')], ['low', T('נמוכה', 'Low')], ['medium', T('בינונית', 'Medium')], ['high', T('גבוהה', 'High')], ['xhigh', T('גבוהה מאוד', 'Very high')], ['max', T('מרבית', 'Maximum')]];
// ---- This phone (Android): what Android lets the app do, each thing with the way to switch it on --------------------
let phoneSt = null;
addEventListener('wm-app-resume', async () => { if (cat === 'phone' && V.set) { phoneSt = await api('/api/android/state').catch(() => phoneSt); renderSettings(true); } });
const PHONE_TOOLS = () => [['sms', T('קריאת הודעות SMS', 'Read SMS messages')], ['sms_send', T('שליחת SMS', 'Send SMS')], ['calls', T('יומן השיחות', 'Call log')], ['dial', T('חיוג', 'Place calls')],
  ['contacts', T('אנשי קשר', 'Contacts')], ['notifications', T('התראות של אפליקציות אחרות', "Other apps' notifications")], ['notif_reply', T('מענה להתראות', 'Reply to notifications')], ['calendar', T('יומן', 'Calendar')], ['location', T('מיקום', 'Location')]];
function phone() {
  const st = V.st, p = phoneSt, ed = st.platform.edition || 'regular';
  if (!p) return [h('p', { class: 'lead' }, T('בודק את הטלפון…', 'Checking the phone…'))];
  const reload = async () => { phoneSt = await api('/api/android/state').catch(() => phoneSt); renderSettings(true); };
  const go = (what) => guard(async () => { await api('/api/android/grant', { what }); setTimeout(reload, 1200); });
  const item = (title, sub, ok, what) => row(title, sub, ok ? h('span', { class: 'pill ok' }, T('פועל', 'On')) : h('button', { class: 'btn sm', onclick: go(what) }, T('הפעל', 'Switch on')));
  const EDN = { regular: T('רגילה', 'Regular'), adb: 'ADB', root: 'root' };
  const edText = { regular: T('הסוכן עובד בתוך המרחב שלו: שיחה וקול, זיכרון, משימות, קבצים, פתיחת אפליקציות ודפדפן משלו. הוא לא פועל בתוך אפליקציות אחרות.', 'The agent works in its own space: chat and voice, memory, tasks, files, opening apps and a browser of its own. It does not act inside other apps.'),
    adb: T('בנוסף למהדורה הרגילה: הסוכן יכול לפעול על המסך בתוך אפליקציות אחרות ולהשתמש בנתוני הטלפון, רק במה שתדליק כאן.', "On top of the regular edition: the agent can act on the screen inside other apps and use the phone's data, only what you switch on here."),
    root: T('בנוסף למהדורת ADB: בטלפון פרוץ הסוכן יכול להריץ פקודות כ-root, כשבחרת ברמה הזאת בהרשאות ומנהל ה-root שבטלפון אישר.', "On top of the ADB edition: on a rooted phone the agent can run commands as root, once you chose that level in Permissions and the phone's root manager allowed it.") }[ed];
  const toolRow = ([id, label]) => { const t = p.tools?.[id] || {}; const needs = id === 'notifications' || id === 'notif_reply' ? 'listener' : 'tool:' + id;
    return row(label, t.on && !t.granted ? T('דלוק, אבל אנדרואיד עוד לא נתן הרשאה', 'On, but Android has not given the permission yet') : null,
      t.on && !t.granted && h('button', { class: 'btn sm', onclick: go(needs) }, T('תן הרשאה', 'Give permission')),
      sw(!!t.on, guard(async () => {
        if (t.on) await api('/api/android/tool', { name: id, on: false });
        else { if (!(await withAuth(label, (auth) => api('/api/android/tool', { name: id, on: true, auth })))) return; if (!t.granted) await api('/api/android/grant', { what: needs }).catch(() => {}); }
        await reload();
      }), label)); };
  return [h('p', { class: 'lead' }, T('מה שאנדרואיד מרשה ל-WitMesh בטלפון הזה. כל דבר מדליקים במקום שאנדרואיד קבע לו, ואפשר לכבות אותו שם בכל רגע.', 'What Android lets WitMesh do on this phone. Each thing is switched on where Android put it, and can be switched off there at any time.')),
    group(row(T('מהדורה: ', 'Edition: ') + EDN[ed], edText), row(st.platform.model || 'Android', 'Android ' + (p.device?.release || st.platform.release || ''))),
    h('div', { class: 'sgt' }, T('בסיס', 'Basics')),
    group(item(T('גישה לקבצים של הטלפון', "Access to the phone's files"), T('בלי זה הסוכן רואה רק את התיקייה של WitMesh עצמו.', "Without it the agent sees only WitMesh's own folder."), p.allFiles, 'allFiles'),
      item(T('התראות', 'Notifications'), T('כדי שהסוכן יודיע כשמשימה מתוזמנת הסתיימה או כשהוא מחכה לאישור.', 'So the agent can tell you a scheduled task finished or that it waits for your yes.'), p.notifications, 'notifications'),
      item(T('מיקרופון', 'Microphone'), T('לשיחה קולית.', 'For a voice conversation.'), p.mic, 'mic'),
      item(T('לעבוד גם כשהמסך כבוי', 'Keep working with the screen off'), T('אחרת אנדרואיד עלול לעכב משימות מתוזמנות ובקשות ממכשירים אחרים.', 'Otherwise Android may delay scheduled tasks and requests from your other devices.'), p.battery, 'battery'),
      item(T('לפתוח אפליקציות גם כש-WitMesh לא על המסך', 'Open apps while WitMesh is not on screen'), T('נדרש רק למשימות מתוזמנות שפותחות אפליקציה. באנדרואיד זה נקרא "הצגה מעל אפליקציות אחרות".', 'Needed only for scheduled tasks that open an app. Android calls it "display over other apps".'), p.overlay, 'overlay')),
    ed === 'regular' ? h('p', { class: 'tiny', style: { margin: '14px 4px' } }, T('פעולה בתוך אפליקציות אחרות ונתוני הטלפון (SMS, שיחות, אנשי קשר) קיימים רק במהדורת ADB ובמהדורת root, שמותקנות מהמחשב.', "Acting inside other apps and the phone's data (SMS, calls, contacts) exist only in the ADB and root editions, which are installed from a computer.")) : [
      h('div', { class: 'sgt' }, T('פעולה בתוך אפליקציות אחרות', 'Acting inside other apps')),
      group(item(T('שירות המסך', 'The screen service'), T('שירות נגישות של אנדרואיד: דרכו הסוכן קורא את המסך, לוחץ ומקליד.', "An Android accessibility service: through it the agent reads the screen, taps and types."), p.accessibility, 'accessibility'),
        ed === 'root' && row('root', p.rooted ? T('הטלפון פרוץ, ומנהל ה-root אישר את WitMesh.', "The phone is rooted and its root manager allowed WitMesh.") : T('לא נמצא root שאושר ל-WitMesh. מאשרים במנהל ה-root שבטלפון (Magisk, KernelSU).', "No root that was allowed to WitMesh was found. Allow it in the phone's root manager (Magisk, KernelSU)."), h('span', { class: 'pill ' + (p.rooted ? 'ok' : '') }, p.rooted ? T('זמין', 'Available') : T('לא זמין', 'Not available')))),
      st.config.permissions.mode !== 'full' && (st.config.permissions.custom?.osLevel || 'user') === 'user' || st.config.permissions.mode === 'basic'
        ? h('p', { class: 'tiny', style: { margin: '8px 4px' } }, T('הכלים האלה פועלים רק כשרמת ההרשאות אינה "משתמש רגיל" (הגדרות ← הרשאות ← לפי בחירת המשתמש).', 'These tools work only when the permission level is not "Regular user" (Settings → Permissions → Custom).')) : null,
      h('div', { class: 'sgt' }, T('נתוני הטלפון', "The phone's data")),
      group(PHONE_TOOLS().map(toolRow)),
      group(row(T('להסתיר מהסוכן קודי אימות', 'Hide one-time codes from the agent'), T('קודים שמגיעים ב-SMS או בהתראה מוחלפים ב"[קוד אימות הוסתר]".', 'Codes that arrive by SMS or in a notification are replaced with "[one-time code hidden]".'),
        sw(p.hideCodes !== false, guard(async () => { if (p.hideCodes !== false) { if (!(await withAuth(T('להראות לסוכן קודי אימות', 'Show one-time codes to the agent'), (auth) => api('/api/android/tool', { name: 'hide_codes', on: false, auth })))) return; } else await api('/api/android/tool', { name: 'hide_codes', on: true }); await reload(); }), T('הסתרת קודים', 'Hide codes'))))]];
}

let subs = null, quotas = null, localFound = null, provPick = '';
const lang = () => (T('he', 'en'));
const noteOf = (x) => (x?.note && typeof x.note === 'object' ? x.note[lang()] : '') || '';
const copyBtn = (text) => h('button', { class: 'btn sm', onclick: async () => { try { await navigator.clipboard.writeText(text); toast(T('הועתק', 'Copied')); } catch { toast(text, 8000); } } }, T('העתק', 'Copy'));
const windowName = (w) => (w.group ? w.group + ' · ' : '') + (w.minutes === 300 ? T('5 שעות', '5 hours') : w.minutes === 10080 ? T('שבוע', 'Week') : w.period === 'monthly' ? T('חודש', 'Month') : w.period === 'weekly' ? T('שבוע', 'Week') : w.minutes ? Math.round(w.minutes / 60) + T(' שעות', ' hours') : T('מכסה', 'Limit'));
function models() {
  const st = V.st, m = st.models, auto = m.mode === 'auto', accounts = st.config.accounts, lv = LEVEL();
  const choice = (b) => act(() => api('/api/provider/choice', b))();
  const labelOf = (ref) => { const i = ref.indexOf(':'), a = accounts.find((x) => x.id === ref.slice(0, i)); return a ? (a.name + ' · ' + (a.info?.[ref.slice(i + 1)]?.name || ref.slice(i + 1))) : ref; };
  const accountCard = (a) => {
    const f = (filter[a.id] || '').toLowerCase(), on = new Set(a.on), sorted = [...a.models].sort((x, y) => (on.has(y) - on.has(x)) || ((a.ratings[y] || 0) - (a.ratings[x] || 0)));
    const shown = sorted.filter((x) => !f || x.toLowerCase().includes(f)), cut = shown.slice(0, f ? 60 : 12), cc = a.kind === 'claude-code', sub = a.cli && st.catalog.find((x) => x.id === a.kind)?.sub;
    const q = a.cli && quotas?.find((x) => x.account === a.id);
    let add;
    return h('div', { class: 'card' },
      h('div', { class: 'row', style: { marginBottom: '6px' } }, h('div', { class: 'grow' }, h('b', {}, cc ? T('חשבון Claude (דרך Claude Code)', 'Claude account (through Claude Code)') : a.name),
        h('div', { class: 'tiny' }, a.signin ? ['Using ChatGPT plan', a.email ? ' · ' + a.email : '', ' · ' + a.models.length + ' ' + T('מודלים', 'models'), ' · ', h('a', { href: 'https://chatgpt.com/settings/usage', target: '_blank', rel: 'noreferrer' }, 'Manage usage')] : (a.cli ? T(`מנוי, דרך ${sub?.app || a.cli} במחשב הזה`, `subscription, through ${sub?.app || a.cli} on this computer`) : cc ? T('דרך Claude Code במחשב הזה', 'through Claude Code on this computer') : a.local ? T('מקומי, על המחשב הזה', 'local, on this computer') : T('ענן, במפתח API', 'cloud, by API key')) + ' · ' + a.models.length + ' ' + T('מודלים', 'models') + (a.plan?.plan ? ' · ' + a.plan.plan : ''))),
        h('button', { class: 'btn sm', title: T('לשאול את החשבון שוב אילו מודלים יש בו', 'Ask the account again which models it has'), onclick: guard(async (e) => { e.currentTarget.disabled = true; try { const r = await api('/api/provider/refresh', { account: a.id }); toast(T(`הרשימה עודכנה: ${r.models.length} מודלים`, `List updated: ${r.models.length} models`)); } finally { await refresh(); renderSettings(true); } }) }, T('עדכן רשימה', 'Update list')),
        ibtn('dots', T('עוד', 'More'), (e) => { const r = e.currentTarget.getBoundingClientRect(); popMenu(r.left, r.bottom + 4, [
          !cc && { icon: 'edit', label: T('שינוי שם', 'Rename'), onclick: async () => { const n = await promptDlg(T('שם החשבון', 'Account name'), a.name); if (n != null) act(() => api('/api/provider/rename', { account: a.id, name: n }))(); } },
          !cc && !a.cli && !a.signin && { icon: 'refresh', label: a.local ? T('שינוי כתובת', 'Change address') : T('החלפת מפתח או כתובת', 'Replace key or address'), onclick: () => { provPick = a.kind; editing = a; renderSettings(true); root.querySelector('#connect')?.scrollIntoView({ behavior: 'smooth' }); } },
          a.cli && { icon: 'x', label: T(`התנתקות מהחשבון בתוך ${sub?.app || a.cli}`, `Sign out inside ${sub?.app || a.cli}`), onclick: async () => { if (await confirmDlg(T('להתנתק מהחשבון בתוכנה של הספק?', "Sign out in the vendor's program?"), T('התנתק', 'Sign out'), true)) act(async () => { await api('/api/provider/sub/signout', { account: a.id }); toast(T('התנתקת. החשבון נשאר ברשימה עד שמנתקים אותו.', 'Signed out. The account stays in the list until you disconnect it.'), 5000); })(); } },
          { icon: 'trash', danger: true, label: T('ניתוק החשבון מהמכשיר', 'Disconnect from this device'), onclick: async () => { if (await confirmDlg(T('לנתק את החשבון הזה מהמכשיר?', 'Disconnect this account from this device?'), T('נתק', 'Disconnect'), true)) act(async () => { const r = await api('/api/provider/disconnect', { account: a.id }); if (a.signin && !r.revoked) toast(T('החשבון נמחק מהמכשיר, אבל OpenAI לא אישרה את הניתוק. מנתקים את WitMesh גם בהגדרות של ChatGPT.', 'The account was removed from this device, but OpenAI did not confirm the sign-out. Disconnect WitMesh in ChatGPT Settings too.'), 10000); })(); } }].filter(Boolean)); })),
      a.signin && a.needsSignIn && h('div', { class: 'warnbox' }, h('p', { class: 'small', style: { margin: '0 0 8px' } }, T('ההתחברות לחשבון פגה או בוטלה. מתחברים שוב כדי להמשיך.', 'The sign-in expired or was removed. Sign in again to continue.')), planButton(a.id)),
      q && (q.error ? h('div', { class: 'tiny', style: { margin: '2px 0 8px' } }, T('המכסה לא נקראה: ', 'The limit could not be read: ') + q.error)
        : h('div', { style: { margin: '2px 0 10px' } }, q.windows.map((w) => h('div', { class: 'quota' }, h('span', { class: 'tiny' }, windowName(w)), h('div', { class: 'qbar' }, h('i', { style: { width: Math.round(w.used) + '%' }, class: w.used >= 90 ? 'hot' : '' })), h('span', { class: 'tiny' }, Math.round(w.used) + '%' + (w.resetsAt ? ' · ' + T('מתאפס ', 'resets ') + when(w.resetsAt) : '')))))),
      a.models.length > 12 && h('input', { class: 'in', style: { margin: '4px 0 6px' }, placeholder: T('חיפוש מודל…', 'Find a model…'), value: filter[a.id] || '', dir: 'ltr', oninput: (e) => { filter[a.id] = e.target.value; const pos = e.target.selectionStart; renderSettings(true); const n = root.querySelector(`input[data-f="${a.id}"]`); n?.focus(); n?.setSelectionRange(pos, pos); }, 'data-f': a.id }),
      cut.map((name) => { const ref = a.id + ':' + name, tr = a.tier?.[name]; return h('div', { class: 'mrow' },
        auto ? sw(on.has(name), () => choice({ on: { account: a.id, model: name, on: !on.has(name) } }), name) : h('button', { class: 'pick' + (m.current === ref ? ' on' : ''), role: 'radio', 'aria-checked': m.current === ref, 'aria-label': name, onclick: () => choice({ current: ref }) }),
        h('span', { class: 'nm', title: a.info?.[name]?.desc || '' }, a.info?.[name]?.name || name),
        tr && h('span', { class: 'pill ' + (tr.tier === 'full' ? 'ok' : 'warn'), title: tr.why || '' }, tr.tier === 'full' ? T('עובד עם כלים', 'works with tools') : T("צ'אט בלבד", 'chat only')),
        h('span', { class: 'pill' + (a.ratings[name] >= 3 ? ' acc' : '') }, lv[a.ratings[name]] || lv[2]),
        !cc && !a.cli && h('button', { class: 'btn sm ghost', title: T('בדיקה קצרה: האם המודל יודע להשתמש בכלים', 'A short test: can this model use tools'), onclick: guard(async (e) => { const b = e.currentTarget; b.disabled = true; b.textContent = T('בודק…', 'Testing…'); try { const r = await api('/api/provider/probe', { account: a.id, model: name }); toast(r.tier === 'full' ? T('המודל עובד עם כלים.', 'The model works with tools.') : T("המודל ענה בלי להשתמש בכלים: מתאים לצ'אט בלבד.", 'The model answered without using tools: fit for chat only.'), 5000); } finally { await refresh(); renderSettings(true); } }) }, T('בדוק', 'Test'))); }),
      shown.length > cut.length && h('div', { class: 'tiny', style: { padding: '8px 0 0' } }, T(`ועוד ${shown.length - cut.length}. אפשר לחפש לפי שם.`, `and ${shown.length - cut.length} more. Search by name.`)),
      !a.cli && h('div', { class: 'row', style: { marginTop: '10px' } }, add = h('input', { class: 'in', dir: 'ltr', placeholder: T('להוסיף מודל לפי שם', 'Add a model by name') }), h('button', { class: 'btn sm', onclick: () => { if (add.value.trim()) choice({ add: { account: a.id, model: add.value.trim() } }); } }, T('הוסף', 'Add'))));
  };
  // the order to try when the chosen model fails
  const fb = m.fallback || [], all = accounts.flatMap((a) => a.models.slice(0, 200).map((x) => a.id + ':' + x)), canAdd = all.filter((r) => !fb.includes(r));
  let fbSel;
  const fallbackCard = accounts.length ? h('div', { class: 'card' }, h('h3', {}, T('רשימת גיבוי', 'Fallback list')),
    h('p', { class: 'tiny', style: { margin: '0 0 8px' } }, T('אם המודל שנבחר נכשל לפני שעשה משהו (מכסה שנגמרה, תקלה אצל הספק), הבקשה עוברת למודלים האלה, לפי הסדר.', 'If the chosen model fails before it did anything (a used-up limit, an outage at the provider), the request moves to these models, in this order.')),
    fb.map((r, i) => h('div', { class: 'mrow' }, h('span', { class: 'pill' }, String(i + 1)), h('span', { class: 'nm' }, labelOf(r)),
      ibtn('up', T('למעלה', 'Up'), () => { if (!i) return; const x = [...fb]; [x[i - 1], x[i]] = [x[i], x[i - 1]]; choice({ fallback: x }); }), ibtn('down', T('למטה', 'Down'), () => { if (i === fb.length - 1) return; const x = [...fb]; [x[i + 1], x[i]] = [x[i], x[i + 1]]; choice({ fallback: x }); }),
      ibtn('x', T('הסר', 'Remove'), () => choice({ fallback: fb.filter((x) => x !== r) })))),
    fb.length < 8 && canAdd.length ? h('div', { class: 'row', style: { marginTop: '8px' } }, fbSel = h('select', { class: 'in' }, canAdd.slice(0, 300).map((r) => h('option', { value: r }, labelOf(r)))), h('button', { class: 'btn sm', onclick: () => choice({ fallback: [...fb, fbSel.value] }) }, T('הוסף', 'Add'))) : null) : null;
  return [h('h2', {}, T('מודלים וחשבונות', 'Models and accounts')),
    accounts.length ? [seg([['auto', T('אוטומטי', 'Automatic')], ['manual', T('ידני', 'Manual')]], m.mode, (v) => choice({ mode: v }), 'acc'),
      h('p', { class: 'lead', style: { marginTop: '10px' } }, auto ? T('לכל בקשה נבחר המודל עם הדירוג הגבוה ביותר לסוג העבודה שלה, מתוך המודלים שמסומנים כאן בכל החשבונות. אם מודל נכשל, הבקשה עוברת למודל הבא בתור, קודם מחשבון אחר.', 'Each request goes to the model rated highest for its kind of work, out of the models switched on here in every account. If a model fails, the request moves to the next best one, first from another account.')
        : T('כל הבקשות הולכות למודל שנבחר כאן.', 'Every request goes to the model chosen here.')),
      group(row(T('רמת חשיבה', 'Thinking level'), T('כמה המודל חושב לפני שהוא עונה. אוטומטית: לפי קושי הבקשה. מודל שלא תומך ברמה שנבחרה מקבל את הקרובה אליה.', 'How much the model thinks before it answers. Automatic: by how hard the request is. A model that does not support the chosen level gets the nearest one.'),
        h('select', { class: 'in', style: { width: 'auto' }, onchange: (e) => choice({ effort: e.target.value }) }, EFFORT().map(([v, l]) => h('option', { value: v, selected: (m.effort || 'auto') === v }, l))))),
      accounts.map(accountCard), fallbackCard] : h('p', { class: 'lead' }, T('עדיין לא מחובר חשבון. מחברים כאן, במכשיר הזה: המפתח נשמר מוצפן במחשב ולא עובר למכשירים אחרים.', 'No account is connected yet. Connect one here, on this device: the key is stored encrypted on this computer and never goes to other devices.')),
    connectCard()];
}
// "Continue with ChatGPT": OpenAI's own sign-in, in the system browser. WitMesh only opens it and waits for the answer.
let planWait = null;
function planButton(account) {
  const b = h('button', { class: 'btn siwc', onclick: guard(async () => {
    b.disabled = true;
    try {
      const r = await api('/api/provider/plan/signin', account ? { account } : {}), id = r.id; planWait = id;
      toast(r.opened ? T('דף ההתחברות של OpenAI נפתח בדפדפן. מתחברים שם וחוזרים לכאן.', "OpenAI's sign-in page opened in the browser. Sign in there and come back here.") : T('הדפדפן לא נפתח. פותחים בו את הכתובת: ', 'The browser did not open. Open this address in it: ') + r.open, r.opened ? 7000 : 20000);
      for (;;) {
        await new Promise((ok) => setTimeout(ok, 1500)); if (planWait !== id) return;
        const s = await api('/api/provider/plan/status', { id });
        if (s.state === 'waiting' || s.state === 'finishing') continue;
        planWait = null;
        if (s.state === 'done') {
          await refresh(); await load(); renderSettings(true);
          if (!localStorage.getItem('wm-plan-seen')) { localStorage.setItem('wm-plan-seen', '1'); let shut; shut = modal(h('div', { class: 'sheet', style: { width: 'min(420px,100%)' } }, h('div', { class: 'body' }, h('h3', {}, "You're using your ChatGPT plan"), h('p', { class: 'small' }, T('WitMesh עובד עכשיו על התוכנית שלך ב-ChatGPT, לא על מפתח API. את השימוש ואת המגבלה של WitMesh מנהלים בהגדרות של ChatGPT.', 'WitMesh now works on your ChatGPT plan, not on an API key. You manage WitMesh\'s usage and its limit in ChatGPT Settings.')), h('p', { class: 'small' }, h('a', { href: 'https://chatgpt.com/settings/usage', target: '_blank', rel: 'noreferrer' }, 'Manage usage')), h('div', { class: 'row', style: { marginTop: '12px' } }, h('button', { class: 'btn primary', onclick: () => shut() }, 'Got it'))))); }
          else toast(T('מחובר.', 'Connected.'));
        } else if (s.state === 'declined') toast(T('ההתחברות לא אושרה.', 'The sign-in was not approved.'), 6000);
        else if (s.state === 'noplan') toast(T('התחברת, אבל השימוש בתוכנית ChatGPT לא אושר. אפשר לנסות שוב ולאשר, או לחבר מפתח API של OpenAI.', 'You signed in, but using the ChatGPT plan was not approved. Try again and approve it, or connect an OpenAI API key.'), 10000);
        else toast(T('ההתחברות לא הושלמה: ', 'The sign-in was not completed: ') + (s.error || ''), 8000);
        return;
      }
    } finally { b.disabled = false; }
  }) }, 'Continue with ChatGPT');
  return b;
}
let editing = null; // the API-key account whose key or address is being replaced in the connect card
function connectCard() {
  const st = V.st; let prov, key, url, name, proto, box, keyL, urlL, protoL, nameL, noteP, keyA, go;
  const catOf = () => st.catalog.find((x) => x.id === prov.value);
  const grp = (label, list) => (list.length ? h('optgroup', { label }, list.map((x) => h('option', { value: x.id }, x.viaClaudeCode ? T('חשבון Claude (דרך Claude Code)', x.name) : x.name))) : null);
  const c = st.catalog, isSubs = (x) => !!x.sub || x.viaClaudeCode;
  const ccFill = async () => {
    box.replaceChildren(h('p', { class: 'muted small' }, T('בודק את Claude Code…', 'Checking Claude Code…')));
    let s; try { s = await api('/api/provider/claude-code'); } catch { s = { installed: false, signedIn: false }; }
    if (prov.value !== 'claude-code') return;
    box.replaceChildren(
      h('p', { class: 'small' }, T('WitMesh עובד דרך Claude Code הרשמי שמותקן במחשב הזה, עם חשבון ה-Claude שמחובר בו. ההתחברות לחשבון נעשית בתוך Claude Code עצמו: WitMesh לא מציג כניסה לחשבון, ולא קורא, שומר או מעביר את פרטי החיבור.', 'WitMesh works through the official Claude Code installed on this computer, with the Claude account signed in there. You sign in inside Claude Code itself: WitMesh shows no account sign-in, and does not read, store or pass on the sign-in details.')),
      !s.installed ? h('p', { class: 'small' }, h('b', {}, T('Claude Code לא מותקן במחשב הזה. ', 'Claude Code is not installed on this computer. ')), T('מתקינים אותו מהאתר הרשמי: ', 'Install it from the official site: '), h('a', { href: 'https://claude.com/product/claude-code', target: '_blank', rel: 'noreferrer' }, 'claude.com/product/claude-code'))
        : s.signedIn ? h('p', { class: 'small' }, h('span', { class: 'pill ok' }, T('Claude Code מחובר לחשבון', 'Claude Code is signed in')), ' ', T('לוחצים "חבר ובדוק".', 'Press "Connect and test".'))
          : h('p', { class: 'small' }, h('b', {}, T('Claude Code מותקן, אבל לא מחובר לחשבון. ', 'Claude Code is installed but not signed in. ')), T('פותחים את Claude Code, מתחברים שם, וחוזרים לכאן.', 'Open Claude Code, sign in there, and come back here.')),
      h('div', { class: 'row wrap' },
        s.installed && !s.signedIn && h('button', { class: 'btn sm', onclick: guard(async () => { const r = await api('/api/provider/claude-code/signin', {}); toast(r.opened ? T('Claude Code נפתח בחלון נפרד. מתחברים שם.', 'Claude Code opened in its own window. Sign in there.') : T('פותחים מסוף, מריצים claude ומתחברים עם ‎/login.', 'Open a terminal, run claude and sign in with /login.'), 6000); }) }, T('פתח את Claude Code להתחברות', 'Open Claude Code to sign in')),
        h('button', { class: 'btn sm', onclick: () => ccFill() }, T('בדוק שוב', 'Check again'))));
  };
  // a subscription through the vendor's own program: is it installed, is somebody signed in inside it
  const subFill = async () => {
    const x = catOf(), id = x.id, sb = x.sub;
    box.replaceChildren(h('p', { class: 'muted small' }, T(`בודק את ${sb.app}…`, `Checking ${sb.app}…`)));
    let info = null, s = null;
    try { subs = await api('/api/provider/subscriptions'); info = subs[id]; if (info?.installed && !info.tooOld) s = await api('/api/provider/sub/status', { id }); } catch (e) { s = { error: e.message }; }
    if (prov.value !== id) return;
    const accepted = !sb.experimental || st.config.accounts.some((a) => a.cli === sb.cli) || risk[id];
    box.replaceChildren(
      h('p', { class: 'small' }, T(`WitMesh עובד דרך ${sb.app}, התוכנה הרשמית של ${sb.vendor}, כמו שהיא, עם החשבון שמחובר בה. ההתחברות נעשית בתוך ${sb.app} עצמה, בחלון שלה: WitMesh לא מציג כניסה לחשבון, ולא קורא, שומר או מעביר את פרטי החיבור. הכלים של ${sb.app} עצמה כבויים, וכל פעולה עוברת דרך ההרשאות של WitMesh.`, `WitMesh works through ${sb.app}, ${sb.vendor}'s official program, as it is, with the account signed in there. You sign in inside ${sb.app} itself, in its own window: WitMesh shows no account sign-in, and does not read, store or pass on the sign-in details. ${sb.app}'s own tools are off, and every action goes through WitMesh's permissions.`)),
      sb.experimental && h('div', { class: 'warnbox' }, h('p', { class: 'small', style: { margin: 0 } }, h('b', {}, T('ניסיוני. ', 'Experimental. ')), T('התנאים של Google מתירים להפעיל את Antigravity כמו שהיא דרך הממשק הרשמי שלה, וכך WitMesh עובד. ועדיין, Google השעתה חשבונות בגלל שימוש של תוכנות אחרות בהתחברות של Antigravity, ויש דיווח אחד על השעיה גם בשימוש מותר. הדרך הבטוחה היא מפתח API של Google Gemini.', "Google's terms allow running Antigravity as it is through its official interface, which is how WitMesh works. Still, Google has suspended accounts over other programs using the Antigravity sign-in, and there is one report of a suspension under permitted use. The safe route is a Google Gemini API key.")),
        h('label', { class: 'row', style: { marginTop: '8px', gap: '8px' } }, h('input', { type: 'checkbox', checked: !!accepted, disabled: st.config.accounts.some((a) => a.cli === sb.cli), onchange: guard(async (e) => { if (e.target.checked) { await api('/api/provider/sub/risk', { id }); risk[id] = true; } else risk[id] = false; subFill(); }) }), h('span', { class: 'small' }, T('הבנתי את הסיכון ואני רוצה לחבר בכל זאת', 'I understand the risk and want to connect anyway')))),
      !info?.installed ? [h('p', { class: 'small' }, h('b', {}, T(`${sb.app} לא מותקנת במחשב הזה. `, `${sb.app} is not installed on this computer. `)), T('מתקינים אותה מהאתר הרשמי, או בפקודה הרשמית הזאת (ב-PowerShell או במסוף):', 'Install it from the official site, or with this official command (in PowerShell or a terminal):')),
        h('div', { class: 'row' }, h('code', { class: 'cmd grow', dir: 'ltr' }, info?.install?.command || ''), copyBtn(info?.install?.command || '')),
        h('p', { class: 'small' }, h('a', { href: info?.install?.url, target: '_blank', rel: 'noreferrer' }, T('דף ההתקנה הרשמי', 'The official install page')))]
        : info.tooOld ? h('p', { class: 'small' }, h('b', {}, T(`הגרסה של ${sb.app} ישנה מדי (${info.version}). `, `${sb.app} is too old (${info.version}). `)), T(`נדרשת ${info.minVersion} ומעלה. מעדכנים אותה ולוחצים "בדוק שוב".`, `Version ${info.minVersion} or newer is needed. Update it and press "Check again".`))
          : s?.error ? h('p', { class: 'small' }, T(`${sb.app} לא ענתה: `, `${sb.app} did not answer: `) + s.error)
            : s?.signedIn ? h('p', { class: 'small' }, h('span', { class: 'pill ok' }, T(`${sb.app} מחוברת לחשבון`, `${sb.app} is signed in`)), ' ', T('לוחצים "חבר ובדוק".', 'Press "Connect and test".'))
              : h('p', { class: 'small' }, h('b', {}, T(`${sb.app} מותקנת, אבל לא מחוברת לחשבון. `, `${sb.app} is installed but not signed in. `)), T('פותחים אותה להתחברות, מתחברים שם, וחוזרים לכאן.', 'Open it to sign in, sign in there, and come back here.')),
      info?.installed && !info.sandboxed && st.platform?.os !== 'windows' && h('p', { class: 'tiny' }, T('במחשב הזה אין ארגז חול (bubblewrap), ולכן התוכנה רצה בלי בידוד נוסף.', 'This computer has no sandbox (bubblewrap), so the program runs without extra isolation.')),
      h('div', { class: 'row wrap' },
        info?.installed && !info.tooOld && s && !s.signedIn && !s.error && h('button', { class: 'btn sm', disabled: !accepted, onclick: guard(async () => { const r = await api('/api/provider/sub/signin', { id }); if (r.opened) toast(T(`${sb.app} נפתחה בחלון נפרד. מתחברים שם, ואז לוחצים "בדוק שוב".`, `${sb.app} opened in its own window. Sign in there, then press "Check again".`), 8000); else box.append(h('p', { class: 'small' }, T('לא הצלחנו לפתוח חלון מסוף. מריצים במסוף את הפקודה הזאת ומתחברים:', 'A terminal window could not be opened. Run this command in a terminal and sign in:')), h('div', { class: 'row' }, h('code', { class: 'cmd grow', dir: 'ltr' }, r.command), copyBtn(r.command))); }) }, T(`פתח את ${sb.app} להתחברות`, `Open ${sb.app} to sign in`)),
        h('button', { class: 'btn sm', onclick: () => subFill() }, T('בדוק שוב', 'Check again'))));
    go.disabled = !(info?.installed && !info.tooOld && s?.signedIn && accepted);
  };
  const localFill = async () => {
    box.replaceChildren(h('p', { class: 'muted small' }, T('מחפש שרתי מודלים במחשב הזה…', 'Looking for model servers on this computer…')));
    try { localFound = (await api('/api/provider/local')).found; } catch { localFound = []; }
    if (!catOf().local) return;
    box.replaceChildren(localFound.length ? h('div', {}, h('p', { class: 'small' }, T('נמצאו במחשב הזה:', 'Found on this computer:')), localFound.map((f) => h('div', { class: 'mrow' }, h('span', { class: 'nm' }, (st.catalog.find((x) => x.id === f.provider)?.name || f.provider) + ' · ' + f.models.length + ' ' + T('מודלים', 'models')), h('code', { class: 'tiny', dir: 'ltr' }, f.baseUrl),
      f.connected ? h('span', { class: 'pill ok' }, T('מחובר', 'connected')) : h('button', { class: 'btn sm', onclick: () => { prov.value = f.provider; provPick = f.provider; fill(); url.value = f.baseUrl; } }, T('בחר', 'Use')))))
      : h('p', { class: 'small' }, T('לא נמצא שרת מודלים שרץ עכשיו במחשב הזה. מפעילים את Ollama או את LM Studio, או מקלידים כתובת.', 'No model server is running on this computer right now. Start Ollama or LM Studio, or type an address.')),
    h('button', { class: 'btn sm', style: { marginTop: '6px' }, onclick: () => localFill() }, T('חפש שוב', 'Look again')));
  };
  const fill = () => {
    const x = catOf(), cc = !!x.viaClaudeCode, sb = !!x.sub, custom = x.id === 'custom', ed = editing && editing.kind === x.id ? editing : null;
    provPick = x.id; url.value = ed?.baseUrl || x.baseUrl || ''; name.value = ed?.name || ''; proto.value = ed?.apiMode || x.apiMode || 'chat';
    keyL.hidden = key.hidden = x.local && !custom || cc || sb; urlL.hidden = url.hidden = cc || sb; protoL.hidden = proto.hidden = !custom; nameL.hidden = name.hidden = cc || sb;
    key.placeholder = ed?.hasKey ? T('ריק = המפתח הקיים נשאר', 'empty = the current key stays') : custom ? T('לא חובה', 'optional') : '';
    keyA.hidden = !x.keyUrl || cc || sb; keyA.href = x.keyUrl || '#';
    noteP.textContent = noteOf(x); noteP.hidden = !noteP.textContent;
    if (x.viaServer) { // a phone: the vendor's program does not run here; a linked WitBox server does that work
      box.hidden = false; go.hidden = true;
      box.replaceChildren(h('p', { class: 'small' }, T(`${cc ? 'Claude Code' : x.sub.app} היא תוכנה למחשב, והיא לא רצה על טלפון. כדי לעבוד איתה מהטלפון מחברים את שרת ה-WitBox שלך: הבוטים שלו מריצים אותה אצלם, והסוכן שכאן פונה אליהם ומקבל את התוצאה.`, `${cc ? 'Claude Code' : x.sub.app} is a program for a computer and does not run on a phone. To work with it from the phone, link your WitBox server: its bots run it there, and the agent here asks them and gets the result.`)),
        h('p', { class: 'small' }, cc ? T('לקלוד ישירות בטלפון הזה: בוחרים ברשימה "Anthropic" ומחברים מפתח API.', 'For Claude directly on this phone: choose "Anthropic" in the list and connect an API key.') : T('לחיבור ישיר בטלפון הזה: בוחרים את אותו ספק תחת "מפתח API".', 'For a direct connection on this phone: choose the same provider under "API key".')),
        h('div', { class: 'row' }, h('button', { class: 'btn sm', onclick: guard(async () => { cat = 'witbox'; draft = null; await load(); renderSettings(true); }) }, st.witbox?.linked ? T('שרת WitBox מחובר', 'A WitBox server is linked') : T('חיבור לשרת WitBox', 'Link a WitBox server'))));
      return;
    }
    if (x.signin) { // OpenAI's own sign-in in the system browser: nothing is typed here
      keyL.hidden = key.hidden = urlL.hidden = url.hidden = nameL.hidden = name.hidden = true; box.hidden = false; go.hidden = true;
      box.replaceChildren(h('p', { class: 'small' }, T('ההתחברות נעשית בדף של OpenAI, בדפדפן של המכשיר. WitMesh לא מציג כניסה משלו ולא רואה את הסיסמה. OpenAI מוסרת ל-WitMesh אישור גישה לשימוש בתוכנית שלך, והוא נשמר מוצפן במכשיר הזה בלבד ולא עובר למכשירים אחרים.', "You sign in on OpenAI's page, in this device's browser. WitMesh shows no sign-in of its own and never sees the password. OpenAI gives WitMesh an access grant for using your plan; it is stored encrypted on this device only and never goes to other devices.")),
        h('p', { class: 'small' }, T('השימוש נספר מהתוכנית שלך ב-ChatGPT. את המגבלה של WitMesh קובעים בהגדרות של ChatGPT, ושם גם מנתקים אותו.', 'Usage counts against your ChatGPT plan. You set WitMesh\'s limit in ChatGPT Settings, and disconnect it there too.')),
        h('div', { class: 'row' }, planButton('')));
      return;
    }
    go.hidden = false;
    box.hidden = !(cc || sb || x.local); go.disabled = false; go.textContent = ed ? T('שמור ובדוק', 'Save and test') : T('חבר ובדוק', 'Connect and test');
    if (cc) ccFill(); else if (sb) subFill(); else if (x.local) localFill();
  };
  const el = h('div', { class: 'card', id: 'connect' }, h('h3', {}, editing ? T('עדכון חשבון', 'Update an account') : T('חיבור חשבון', 'Connect an account')),
    h('label', { class: 'f' }, T('ספק', 'Provider')), prov = h('select', { class: 'in', onchange: () => { editing = null; fill(); } },
      !S.android && grp(S.android ? T('דרך שרת WitBox מחובר (לא רץ על טלפון)', 'Through a linked WitBox server (does not run on a phone)') : T('מנוי קיים, דרך התוכנה הרשמית של הספק', "An existing subscription, through the vendor's official program"), c.filter(isSubs)),
      grp(T('התחברות לחשבון, בדף הרשמי של הספק', "Account sign-in, on the provider's official page"), c.filter((x) => x.signin)),
      grp(T('מפתח API', 'API key'), c.filter((x) => !isSubs(x) && !x.signin && !x.local && x.id !== 'custom')),
      grp(S.android ? T('מודל מקומי (שרת מודלים ברשת שלך)', 'A local model (a model server on your network)') : T('מודל מקומי, על המחשב הזה', 'A local model, on this computer'), c.filter((x) => x.local)),
      grp(T('אחר', 'Other'), c.filter((x) => x.id === 'custom')),
      S.android && grp(S.android ? T('דרך שרת WitBox מחובר (לא רץ על טלפון)', 'Through a linked WitBox server (does not run on a phone)') : T('מנוי קיים, דרך התוכנה הרשמית של הספק', "An existing subscription, through the vendor's official program"), c.filter(isSubs))),
    noteP = h('p', { class: 'tiny', style: { margin: '6px 0 0' }, hidden: true }),
    keyL = h('label', { class: 'f' }, T('מפתח API', 'API key'), ' ', keyA = h('a', { target: '_blank', rel: 'noreferrer', class: 'tiny' }, T('איפה מקבלים מפתח', 'Where to get a key'))), key = h('input', { class: 'in', type: 'password', autocomplete: 'off', dir: 'ltr' }),
    urlL = h('label', { class: 'f' }, T('כתובת', 'Address')), url = h('input', { class: 'in', type: 'text', dir: 'ltr' }),
    protoL = h('label', { class: 'f' }, T('פרוטוקול', 'Protocol')), proto = h('select', { class: 'in' }, [['chat', 'OpenAI Chat Completions'], ['responses', 'OpenAI Responses'], ['anthropic', 'Anthropic Messages']].map(([v, l]) => h('option', { value: v }, l))),
    nameL = h('label', { class: 'f' }, T('שם לתצוגה (לא חובה)', 'Display name (optional)')), name = h('input', { class: 'in', type: 'text', dir: 'auto', maxlength: 40 }),
    box = h('div', { hidden: true, style: { marginTop: '10px' } }),
    h('div', { class: 'row', style: { marginTop: '12px' } }, go = h('button', { class: 'btn primary', onclick: guard(async (e) => { const b = e.currentTarget, x = catOf(); b.disabled = true; try { const r = await api('/api/provider/connect', { id: prov.value, apiKey: key.value, baseUrl: url.value, name: name.value, ...(x.id === 'custom' ? { apiMode: proto.value } : {}), ...(editing && editing.kind === x.id ? { account: editing.id } : {}), ...(x.sub?.experimental ? { acceptRisk: !!risk[x.id] } : {}) }); toast(T(`מחובר. נמצאו ${r.models.length} מודלים.`, `Connected. ${r.models.length} models found.`), 5000); key.value = ''; editing = null; quotas = null; await refresh(); await load(); renderSettings(true); } finally { b.disabled = false; } }) }, T('חבר ובדוק', 'Connect and test')),
      editing && h('button', { class: 'btn', onclick: () => { editing = null; renderSettings(true); } }, T('ביטול', 'Cancel'))));
  if (provPick && c.some((x) => x.id === provPick)) prov.value = provPick; else if (S.android) prov.value = 'anthropic'; else if (!st.config.accounts.some((a) => a.kind === 'claude-code')) prov.value = 'claude-code';
  setTimeout(fill, 0); return el;
}
const risk = {};

// ---- permissions: three modes; only the third is chosen permission by permission ---------------------------------------------------------------
const ASK = () => [['delete', T('מחיקת קבצים', 'Deleting files')], ['send', T('שליחת הודעות ומידע החוצה', 'Sending messages and data out')], ['pay', T('תשלומים', 'Payments')], ['install', T('התקנת תוכנה', 'Installing software')], ['system', T('שינוי הגדרות מערכת', 'Changing system settings')], ['screen', T('עבודה על המסך (עכבר ומקלדת)', 'Working on the screen (mouse and keyboard)')]];
function perms() {
  const st = V.st, c = st.config;
  draft ||= { dirty: false, mode: c.permissions.mode, custom: JSON.parse(JSON.stringify(c.permissions.custom)), inbound: { ...c.inbound }, role: c.device.role, kind: c.device.kind };
  const d = draft, touch = (fn) => () => { fn(); d.dirty = true; lit(); renderSettings(true); };
  const opt = (id, title, text) => h('button', { class: 'opt' + (d.mode === id ? ' on' : ''), role: 'radio', 'aria-checked': d.mode === id, onclick: touch(() => { d.mode = id; }) }, h('i', { class: 'rd' }), h('div', {}, h('b', {}, title), h('small', {}, text)));
  const save = async () => {
    const body = {}; const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    if (d.mode !== c.permissions.mode || (d.mode === 'custom' && !same(d.custom, c.permissions.custom))) body.permissions = { mode: d.mode, custom: d.custom };
    if (!same(d.inbound, c.inbound)) body.inbound = d.inbound;
    if (d.role !== c.device.role) body.role = d.role; if (d.kind !== c.device.kind) body.kind = d.kind;
    if (!Object.keys(body).length) { d.dirty = false; return renderSettings(true); }
    if (await withAuth(T('שינוי הרשאות', 'Change permissions'), (auth) => api('/api/permissions', { ...body, auth }))) { draft = null; renderSettings(true); renderMsgs(); }
  };
  let apps, folders;
  const custom = d.mode === 'custom' && [
    h('div', { class: 'sgt' }, T('רמה במחשב', 'Level on the computer')),
    seg([['user', T('משתמש רגיל', 'Regular user')], ['admin', S.android ? T('שליטה במסך ובנתוני הטלפון', "The screen and the phone's data") : T('אדמיניסטרטור', 'Administrator'), !st.levels.admin], ['root', T('root: מצב מסוכן', 'root: dangerous mode'), !st.levels.root]], d.custom.osLevel, (v) => touch(() => { d.custom.osLevel = v; })()),
    S.android ? h('p', { class: 'tiny', style: { margin: '6px 4px 0' } }, d.custom.osLevel === 'root' ? T('מצב מסוכן: הסוכן מריץ פקודות כ-root בלי לשאול בכל פעם, וגם פועל על המסך ובנתוני הטלפון.', "Dangerous mode: the agent runs commands as root without asking each time, and also acts on the screen and the phone's data.")
      : d.custom.osLevel === 'admin' ? T('הסוכן פועל גם באפליקציות אחרות ובנתוני הטלפון, לפי מה שהדלקת ב"הטלפון הזה".', 'The agent also acts in other apps and on the phone\'s data, as far as you switched on in "This phone".')
        : st.platform.edition === 'regular' ? T('זו המהדורה הרגילה: הסוכן עובד בתוך המרחב שלו, בקבצים, באפליקציות שהוא פותח ובדפדפן שלו. לפעולה בתוך אפליקציות אחרות צריך את מהדורת ADB או root.', 'This is the regular edition: the agent works in its own space, in files, in apps it opens and in its own browser. Acting inside other apps needs the ADB or root edition.')
          : T('הסוכן לא פועל בתוך אפליקציות אחרות ולא קורא את נתוני הטלפון.', "The agent does not act inside other apps and does not read the phone's data.")) :
    h('p', { class: 'tiny', style: { margin: '6px 4px 0' } }, !st.levels.admin ? T('למשתמש הזה אין הרשאות מנהל במחשב, ולכן אי אפשר לבחור רמה גבוהה יותר.', 'This user has no administrator rights on this computer, so a higher level cannot be chosen.') : d.custom.osLevel === 'root' ? T('מצב מסוכן: פקודות מנהל רצות בלי לשאול בכל פעם.', 'Dangerous mode: administrator commands run without asking each time.') : d.custom.osLevel === 'admin' ? T('פקודת מנהל שואלת אותך בכל פעם.', 'An administrator command asks you each time.') : T('שום דבר לא רץ כמנהל.', 'Nothing runs as administrator.')),
    h('div', { class: 'sgt' }, T('לשאול אותי לפני', 'Ask me before')),
    group(ASK().map(([k, label]) => row(label, null, sw(d.custom.ask[k] !== false, touch(() => { d.custom.ask[k] = d.custom.ask[k] === false; }), label))), row(T('פעולה שאי אפשר לבטל', 'An action that cannot be undone'), T('תמיד שואל', 'Always asks'), h('span', { class: 'pill ok' }, T('תמיד', 'always')))),
    h('div', { class: 'sgt' }, T('כלים שמותר לסוכן להשתמש בהם', 'Tools the agent may use')),
    h('div', { class: 'chips2' }, h('button', { class: d.custom.tools.length ? '' : 'on', style: { direction: 'inherit' }, onclick: touch(() => { d.custom.tools = []; }) }, T('כל הכלים', 'All tools')),
      st.tools.map((t) => h('button', { class: d.custom.tools.includes(t.name) ? 'on' : '', title: t.description, onclick: touch(() => { const s = new Set(d.custom.tools); s.has(t.name) ? s.delete(t.name) : s.add(t.name); d.custom.tools = [...s]; }) }, t.name))),
    h('div', { class: 'grid2', style: { marginTop: '6px' } },
      h('div', {}, h('label', { class: 'f' }, T('תוכנות מותרות (ריק = הכול)', 'Allowed programs (empty = all)')), apps = h('textarea', { class: 'in', dir: 'ltr', style: { minHeight: '64px' }, placeholder: 'git, python, code', oninput: () => { d.custom.apps = apps.value.split(/[,\n]/).map((x) => x.trim()).filter(Boolean); d.dirty = true; lit(); } }, d.custom.apps.join(', '))),
      h('div', {}, h('label', { class: 'f' }, T('תיקיות מותרות (אחת בשורה; ריק = הכול)', 'Allowed folders (one per line; empty = all)')), folders = h('textarea', { class: 'in', dir: 'ltr', style: { minHeight: '64px' }, oninput: () => { d.custom.folders = folders.value.split('\n').map((x) => x.trim()).filter(Boolean); d.dirty = true; lit(); } }, d.custom.folders.join('\n'))))];
  const lit = () => { const b = document.querySelector('#permSave'); if (b) b.disabled = false; };
  return [h('h2', {}, T('הרשאות', 'Permissions')), h('p', { class: 'lead' }, T('רק אתה משנה הרשאות. הסוכן לא יכול להעלות לעצמו הרשאות, וכל שינוי כאן דורש אימות.', 'Only you change permissions. The agent cannot raise its own, and every change here is confirmed.')),
    h('div', { role: 'radiogroup' },
      opt('basic', T('בסיסיות', 'Basic'), T('משתמש רגיל. שואל אותך לפני מחיקה, שליחה, תשלום, התקנה, שינוי הגדרות מערכת ועבודה על המסך. מומלץ.', 'A regular user. Asks you before deleting, sending, paying, installing, changing system settings and working on the screen. Recommended.')),
      opt('full', T('מלאות', 'Full'), T('עובד חופשי ושואל רק לפני פעולה שאי אפשר לבטל.', 'Works freely and asks only before an action that cannot be undone.') + (st.levels.admin ? T(' פקודת מנהל שואלת בכל פעם.', ' An administrator command asks each time.') : '')),
      opt('custom', T('לפי בחירת המשתמש', 'Custom'), T('בוחרים כל הרשאה בנפרד.', 'Choose each permission on its own.'))),
    custom,
    h('div', { class: 'sgt' }, T('מה מותר למכשירים אחרים ול-WitBox לבקש מכאן', 'What other devices and WitBox may ask of this one')),
    group(row(T('שאלות לזיכרון', 'Memory questions'), T('רק ידע על המשתמש; ידע של המכשיר נשאר כאן', 'Knowledge about the user only; device knowledge stays here'), sw(d.inbound.memory, touch(() => { d.inbound.memory = !d.inbound.memory; }), T('שאלות לזיכרון', 'Memory questions'))),
      row(T('עבודה', 'Work'), null, seg([['ask', T('באישור כאן', 'With a yes here')], ['allow', T('מותר', 'Allowed')], ['deny', T('אסור', 'Not allowed')]], d.inbound.tasks, (v) => touch(() => { d.inbound.tasks = v; })()))),
    h('div', { class: 'sgt' }, T('הסוכן במכשיר הזה', 'The agent on this device')),
    group(row(T('תפקיד', 'Role'), T('קובע איזה ידע עובר לכאן ממכשירים אחרים', 'Decides which knowledge comes here from other devices'), h('select', { class: 'in', style: { width: 'auto' }, onchange: (e) => { d.role = e.target.value; d.dirty = true; lit(); } }, Object.entries(st.roles).map(([id, r]) => h('option', { value: id, selected: id === d.role }, r[S.lang])))),
      row(T('סוג המכשיר', 'Device kind'), T('שרת רק מקבל עבודה ולא מבקש ממכשירים אחרים', 'A server only receives work and asks nothing of other devices'), seg([['desktop', T('מחשב אישי', 'Personal')], ['server', T('שרת', 'Server')]], d.kind, (v) => touch(() => { d.kind = v; })()))),
    h('div', { class: 'row perm-save' }, h('button', { class: 'btn primary', id: 'permSave', disabled: !d.dirty, onclick: save }, T('שמור', 'Save')), d.dirty && h('button', { class: 'btn', onclick: () => { draft = null; renderSettings(true); } }, T('בטל שינויים', 'Discard')),
      c.permissions.changedAt > 0 && h('span', { class: 'tiny' }, T('שונה לאחרונה: ', 'Last changed: ') + when(c.permissions.changedAt)))];
}

// ---- memory -----------------------------------------------------------------------------------------------------------------------------------------
function memory() {
  const m = data.memory || { items: [], conflicts: [] }, st = V.st; let key, text, scope, topic; const custom = {};
  const settle = (c, choice) => act(async () => { const r = await api('/api/conflict', { id: c.id, choice, text: custom[c.id]?.value }); toast(r.pending.length ? T('נשמר כאן. המכשיר השני יתעדכן כשיתחבר.', 'Saved here. The other device updates when it connects.') : T('נשמר ועודכן', 'Saved and updated')); })();
  return [h('h2', {}, T('זיכרון', 'Memory')),
    m.conflicts.map((c) => h('div', { class: 'ask pending', style: { maxWidth: 'none', marginBottom: '10px' } }, h('b', {}, T('סתירה: ', 'Conflict: '), h('code', {}, c.key)),
      h('table', {}, h('tr', {}, h('th', {}, T('כאן', 'Here') + ` · ${when(c.mine.at)}`), h('th', {}, `${c.peerName} · ${when(c.theirs.at)}`)), h('tr', {}, h('td', { dir: 'auto' }, c.mine.text), h('td', { dir: 'auto' }, c.theirs.text || h('i', { class: 'muted' }, T('מסומן רגיש שם ולא הועבר', 'marked sensitive there; not shared'))))),
      h('div', { class: 'btns' }, h('button', { class: 'btn sm', onclick: () => settle(c, 'mine') }, T('מה שכאן נכון', 'This device is right')), c.theirs.text && h('button', { class: 'btn sm', onclick: () => settle(c, 'theirs') }, T('הצד השני צודק', 'The other is right'))),
      h('div', { class: 'row', style: { marginTop: '8px' } }, custom[c.id] = h('input', { class: 'in', dir: 'auto', placeholder: T('או תשובה אחרת', 'or another answer') }), h('button', { class: 'btn sm', onclick: () => settle(c, 'custom') }, T('שמור', 'Save'))))),
    h('div', { class: 'card' }, h('h3', {}, T('להוסיף לזיכרון', 'Add to memory')),
      h('div', { class: 'grid2' }, h('div', {}, h('label', { class: 'f' }, T('שם קצר', 'Short name')), key = h('input', { class: 'in', dir: 'ltr', placeholder: 'user.city' })),
        h('div', {}, h('label', { class: 'f' }, T('של מי', 'Scope')), scope = h('select', { class: 'in' }, h('option', { value: 'user' }, T('ידע על המשתמש (משותף)', 'About the user (shared)')), h('option', { value: 'device' }, T('ידע של המכשיר (נשאר כאן)', 'About this device (stays here)')))),
        h('div', {}, h('label', { class: 'f' }, T('נושא', 'Topic')), topic = h('select', { class: 'in' }, st.topics.map((t) => h('option', {}, t))))),
      h('label', { class: 'f' }, T('מה לזכור', 'What to remember')), text = h('textarea', { class: 'in', dir: 'auto', style: { minHeight: '60px' } }),
      h('div', { class: 'row wrap', style: { marginTop: '10px' } }, h('button', { class: 'btn primary', onclick: act(async () => { const r = await api('/api/memory', { key: key.value, text: text.value, scope: scope.value, topics: [topic.value] }); if (r.conflicts) toast(T('יש תשובה אחרת במקום אחר. בוחרים למעלה.', 'There is a different answer elsewhere. Choose above.'), 6000); }) }, T('שמור', 'Save')),
        (st.manyDevices || st.witbox.linked) && h('button', { class: 'btn', onclick: async () => { const q = await promptDlg(T('על מה לבדוק אצל המכשירים האחרים ו-WitBox?', 'What should be checked with the other devices and WitBox?'), '', T('בדוק', 'Check')); if (!q) return; act(async () => { const r = await api('/api/memory/check', { q }); toast(T(`נשאלו ${r.asked} · נלמדו ${r.adopted} · סתירות ${r.conflicts} · מוחזקים ${r.held}`, `Asked ${r.asked} · learned ${r.adopted} · conflicts ${r.conflicts} · held ${r.held}`), 7000); })(); } }, T('לבדוק אצל האחרים', 'Check with the others')))),
    h('div', { class: 'sgt' }, T('מה שנשמר', 'What is kept') + ` (${m.items.length})`),
    m.items.length ? group(m.items.map((i) => h('div', { class: 'srow' }, h('div', { class: 'grow' }, h('div', { dir: 'auto' }, i.text), h('div', { class: 'tiny' }, h('code', { dir: 'ltr' }, i.key), ' · ', i.scope === 'device' ? T('מכשיר', 'device') : T('משתמש', 'user'), ' · ', i.topics.join(', '), i.sensitive ? ' · ' + T('רגיש', 'sensitive') : '', ' · ', when(i.at), ' · ', i.deviceName)),
      ibtn('trash', T('שכח', 'Forget'), act(() => api('/api/memory/forget', { id: i.id })))))) : h('p', { class: 'lead' }, T('עדיין ריק.', 'Nothing yet.'))];
}

// ---- scheduled tasks ------------------------------------------------------------------------------------------------------------------------------------
function tasks() {
  let name, what, type, time, minutes, at, tl, ml, al;
  const sched = () => (type.value === 'daily' ? { type: 'daily', time: time.value } : type.value === 'interval' ? { type: 'interval', minutes: Number(minutes.value) } : { type: 'once', at: at.value });
  const say = (s) => (s.type === 'daily' ? T('כל יום ב-', 'daily at ') + s.time : s.type === 'interval' ? T(`כל ${s.minutes} דקות`, `every ${s.minutes} min`) : T('פעם אחת: ', 'once: ') + when(s.at));
  const pick = () => { tl.hidden = type.value !== 'daily'; ml.hidden = type.value !== 'interval'; al.hidden = type.value !== 'once'; };
  return [h('h2', {}, T('משימות מתוזמנות', 'Scheduled tasks')),
    h('div', { class: 'card' }, h('h3', {}, T('משימה חדשה', 'New task')),
      h('div', { class: 'grid2' }, h('div', {}, h('label', { class: 'f' }, T('שם', 'Name')), name = h('input', { class: 'in', dir: 'auto' })),
        h('div', {}, h('label', { class: 'f' }, T('מתי', 'When')), type = h('select', { class: 'in', onchange: pick }, h('option', { value: 'daily' }, T('כל יום', 'Daily')), h('option', { value: 'interval' }, T('כל כמה דקות', 'Every N minutes')), h('option', { value: 'once' }, T('פעם אחת', 'Once')))),
        tl = h('div', {}, h('label', { class: 'f' }, T('שעה', 'Time')), time = h('input', { class: 'in', type: 'time', value: '08:00' })), ml = h('div', { hidden: true }, h('label', { class: 'f' }, T('דקות', 'Minutes')), minutes = h('input', { class: 'in', type: 'number', min: 1, value: 60 })), al = h('div', { hidden: true }, h('label', { class: 'f' }, T('תאריך ושעה', 'Date and time')), at = h('input', { class: 'in', type: 'datetime-local' }))),
      h('label', { class: 'f' }, T('מה לעשות', 'What to do')), what = h('textarea', { class: 'in', dir: 'auto', style: { minHeight: '60px' } }),
      h('div', { class: 'row', style: { marginTop: '10px' } }, h('button', { class: 'btn primary', onclick: act(() => api('/api/routines', { name: name.value, prompt: what.value, schedule: sched(), localOnly: !!V.st.config.ui.localOnly })) }, T('תזמן', 'Schedule')))),
    data.routines.length ? group(data.routines.map((r) => h('div', { class: 'srow' }, h('div', { class: 'grow' }, h('div', { dir: 'auto' }, h('b', {}, r.name)), h('div', { class: 'tiny', dir: 'auto' }, r.prompt.slice(0, 140)), h('div', { class: 'tiny' }, say(r.schedule) + ' · ' + T('הבא: ', 'next: ') + (when(r.next) || '—') + (r.last ? ' · ' + T('אחרון: ', 'last: ') + when(r.last.at) : ''))),
      ibtn('play', T('הרץ עכשיו', 'Run now'), act(() => api('/api/routines/run', { id: r.id }))), sw(r.enabled, act(() => api('/api/routines/patch', { id: r.id, enabled: !r.enabled })), T('פעילה', 'Enabled')), ibtn('trash', T('מחק', 'Delete'), act(() => api('/api/routines/delete', { id: r.id })))))) : h('p', { class: 'lead' }, T('אין משימות.', 'No tasks.'))];
}

// ---- devices ----------------------------------------------------------------------------------------------------------------------------------------------
function qr(text) { const m = qrMatrix(text), c = h('canvas', { class: 'qr', width: m.length * 4, height: m.length * 4, role: 'img', 'aria-label': 'QR' }), g = c.getContext('2d'); g.fillStyle = '#000'; m.forEach((r, y) => r.forEach((on, x) => on && g.fillRect(x * 4, y * 4, 4, 4))); return c; }
function devices() {
  const st = V.st, mm = st.mesh, c = st.config; let code;
  const stateText = { off: T('כבוי', 'Off'), unavailable: T('רכיב הרשת חסר', 'The network component is missing'), starting: T('מתחיל…', 'Starting…'), 'needs-login': T('צריך להתחבר ל-Tailscale', 'Sign in to Tailscale'), running: T('מחובר', 'Connected') }[mm.state] || mm.state;
  return [h('h2', {}, T('מכשירים', 'Devices')), h('p', { class: 'lead' }, T('סוכן אחד עובד בלי זה. ממכשיר שני, הסוכנים מדברים ישירות ורק דרך Tailscale, באותו חשבון. Tailscale מובנה בתוכנה ואין צורך להתקין אותו.', 'One agent works without this. From a second device on, the agents talk directly and only through Tailscale, in the same account. Tailscale is built in; nothing else to install.')),
    group(row(T('חיבור בין מכשירים', 'Connecting devices'), mm.self ? `${mm.self.name} · ${mm.self.login}` : null, h('span', { class: 'pill' + (mm.state === 'running' ? ' ok' : '') }, stateText), c.mesh.enabled && ibtn('refresh', T('רענן', 'Refresh'), act(() => api('/api/mesh/refresh', {}))), sw(c.mesh.enabled, act(() => api('/api/mesh/enable', { on: !c.mesh.enabled })), T('חיבור בין מכשירים', 'Connecting devices')))),
    mm.state === 'needs-login' && mm.authUrl && h('div', { class: 'notice', style: { maxWidth: 'none', margin: '8px 0' } }, h('div', {}, T('פותחים את הקישור ומתחברים עם חשבון ה-Tailscale שלך: ', 'Open this link and sign in with your Tailscale account: '), h('a', { href: mm.authUrl, target: '_blank', rel: 'noreferrer' }, mm.authUrl))),
    st.totpPending && h('div', { class: 'ask pending', style: { maxWidth: 'none', margin: '10px 0' } }, h('b', {}, T('אפליקציית אימות', 'Authenticator app')), h('div', { class: 'sum' }, T('מעכשיו יש יותר ממכשיר אחד, ולכן שינוי הרשאות דורש קוד מאפליקציית אימות וגם אישור ממכשיר אחר. סורקים את הקוד ומקלידים את 6 הספרות כדי לסיים.', 'There is now more than one device, so changing permissions needs a code from an authenticator app and a yes from another device. Scan this and type the 6 digits to finish.')),
      totpInfo ? h('div', { class: 'row wrap' }, qr(totpInfo.uri), h('div', {}, h('div', { class: 'tiny' }, T('או להקליד ידנית:', 'or type it in:')), h('code', {}, totpInfo.secret), h('div', { class: 'row', style: { marginTop: '8px' } }, code = h('input', { class: 'in', inputMode: 'numeric', maxLength: 6, dir: 'ltr', 'aria-label': T('קוד', 'Code') }), h('button', { class: 'btn acc', onclick: act(async () => { await api('/api/mesh/totp/confirm', { code: code.value }); totpInfo = null; }) }, T('אשר', 'Confirm')))))
        : h('button', { class: 'btn acc', onclick: guard(async () => { totpInfo = await api('/api/mesh/totp'); renderSettings(true); }) }, T('הצג קוד', 'Show the code'))),
    h('div', { class: 'sgt' }, T('המכשירים שלי', 'My devices')),
    st.devices.length ? group(st.devices.map((d) => h('div', { class: 'srow' }, h('div', { class: 'grow' }, h('div', {}, h('b', {}, d.name)), h('div', { class: 'tiny' }, `${d.os} · ${st.roles[d.role]?.[S.lang] || d.role} · ${d.kind}`)),
      h('span', { class: 'pill' + (d.online ? ' ok' : '') }, d.online ? T('מחובר', 'online') : T('לא מחובר', 'offline')), !d.trusted && h('span', { class: 'pill warn' }, T('לא הצטרף', 'not joined')),
      !d.trusted && d.online && h('button', { class: 'btn sm acc', onclick: act(async () => { toast(T('מאשרים במכשיר השני…', 'Approve on the other device…'), 15000); await api('/api/mesh/join', { deviceId: d.id }); toast(T('הצטרף', 'Joined')); }) }, T('הצטרף', 'Join')),
      h('button', { class: 'btn sm danger', onclick: async () => { if (await withAuth(T('ביטול גישה ל-', 'Cut off ') + d.name, (auth) => api('/api/mesh/revoke', { deviceId: d.id, auth }))) renderSettings(true); } }, T('אבד: בטל גישה', 'Lost: cut off'))))) : h('p', { class: 'lead' }, T('אין מכשירים אחרים.', 'No other devices.')),
    c.security.revoked.length > 0 && [h('div', { class: 'sgt' }, T('מכשירים שבוטלו', 'Cut-off devices')), group(c.security.revoked.map((r) => row(r.name || r.deviceId, when(r.at), h('button', { class: 'btn sm', onclick: async () => { if (await withAuth(T('להחזיר גישה', 'Let it back in'), (auth) => api('/api/mesh/unrevoke', { deviceId: r.deviceId, auth }))) renderSettings(true); } }, T('החזר', 'Restore'))))), h('p', { class: 'tiny' }, T('כדאי גם להסיר את המכשיר מחשבון ה-Tailscale שלך.', 'Also remove the device from your Tailscale account.'))]];
}

// ---- WitBox ----------------------------------------------------------------------------------------------------------------------------------------------------
function witbox() {
  const w = V.st.witbox; let url;
  const link = (body) => act(async () => { const r = await api('/api/witbox/link', body); toast(r.state === 'approved' ? T('מחובר ל-WitBox', 'Linked to WitBox') : T('הבקשה נשלחה. מאשרים אותה ב-WitBox (הגדרות › WitMesh).', 'The request was sent. Approve it in WitBox (Settings › WitMesh).'), 7000); })();
  const stateText = { online: T('מחובר', 'Connected'), offline: T('השרת לא עונה כרגע; הסוכן ממשיך לעבוד לבד', 'The server does not answer now; the agent goes on working alone'), off: '' }[w.state] || w.state;
  return [h('h2', {}, 'WitBox'), h('p', { class: 'lead' }, T('אחרי החיבור הסוכן הזה מוצג ב-WitBox כבוט נוסף, אפשר לתת לו עבודה משם, והזיכרון המרכזי נמצא בשרת. ההגדרות שלו ניתנות לשינוי גם מתוך WitBox; שינוי הרשאות מאושר תמיד כאן, במחשב הזה.', 'Once linked, this agent shows in WitBox as one more bot, work can be handed to it from there, and the central memory is on the server. Its settings can be changed from WitBox too; a change of permissions is always confirmed here, on this computer.')),
    w.linked ? group(row(w.name || 'WitBox', w.url || T('באותו מחשב', 'on this computer'), h('span', { class: 'pill' + (w.state === 'online' ? ' ok' : ' warn') }, w.state === 'online' ? T('מחובר', 'Connected') : T('לא זמין', 'Unavailable')),
      h('button', { class: 'btn sm danger', onclick: async () => { if (await confirmDlg(T('לנתק את הסוכן הזה מ-WitBox?', 'Unlink this agent from WitBox?'), T('נתק', 'Unlink'), true)) act(() => api('/api/witbox/leave', {}))(); } }, T('נתק', 'Unlink'))),
      w.state !== 'online' && stateText ? h('div', { class: 'srow tiny' }, stateText) : null)
      : [w.state === 'waiting' && h('div', { class: 'notice', style: { maxWidth: 'none', marginBottom: '10px' } }, T('ממתין לאישור ב-WitBox (הגדרות › WitMesh)…', 'Waiting for approval in WitBox (Settings › WitMesh)…')),
        w.found ? group(row(T('נמצא שרת WitBox במחשב הזה', 'A WitBox server works on this computer'), `${w.found.name}${w.found.version ? ' · ' + w.found.version : ''}`, h('button', { class: 'btn acc sm', onclick: () => link({}) }, T('חבר', 'Connect')))) : h('p', { class: 'tiny' }, T('לא נמצא שרת WitBox במחשב הזה.', 'No WitBox server was found on this computer.')),
        h('div', { class: 'sgt' }, T('שרת WitBox במחשב אחר', 'A WitBox server on another computer')),
        h('div', { class: 'card' }, h('label', { class: 'f', style: { marginTop: 0 } }, T('כתובת השרת ב-Tailscale', "The server's Tailscale address")), h('div', { class: 'row' }, url = h('input', { class: 'in', dir: 'ltr', placeholder: 'https://witbox.tailnet-name.ts.net', value: w.url || '' }), h('button', { class: 'btn', onclick: () => url.value.trim() && link({ url: url.value.trim() }) }, T('חבר', 'Connect'))),
          h('p', { class: 'tiny', style: { margin: '8px 0 0' } }, T('המחשב הזה צריך להיות מחובר ל-Tailscale באותו חשבון. את הבקשה מאשרים ב-WitBox.', 'This computer has to be on Tailscale in the same account. The request is approved in WitBox.')))]];
}

// ---- general -------------------------------------------------------------------------------------------------------------------------------------------------------
function general() {
  const st = V.st, c = st.config; let name;
  const set = (b) => act(() => api('/api/settings', b))();
  return [h('h2', {}, T('כללי', 'General')),
    group(h('div', { class: 'srow' }, h('div', { class: 'grow' }, h('div', {}, T('שם המכשיר', 'Device name'))), name = h('input', { class: 'in', style: { width: '190px' }, value: c.device.name, dir: 'auto' }), h('button', { class: 'btn sm', onclick: () => set({ name: name.value }) }, T('שמור', 'Save'))),
      row(T('שפה', 'Language'), null, seg([['he', 'עברית'], ['en', 'English']], c.lang, (v) => set({ lang: v }))),
      row(T('ערכת צבעים', 'Colour theme'), T('הצבע של הסוכן ושל החלון. ענבר תמיד אומר "מחכה לך" ואדום תמיד "עצור".', 'The colour of the agent and of the window. Amber always means "waiting for you" and red always "stop".'))),
    h('div', { class: 'sgroup themes' }, THEMES.map(([id, he, en]) => h('button', { 'aria-pressed': String(themeNow() === id), 'data-set': id, onclick: () => { setTheme(id); renderSettings(true); } },
      h('span', { class: 'swatch', style: { background: 'var(--bg)' } }, h('i', { style: { background: 'var(--you)' } }), h('b', { style: { background: 'var(--co)' } }), h('i', { style: { background: 'var(--co)' } })), T(he, en)))),
    h('div', { class: 'sgt' }, T('קול', 'Voice')),
    group(row(T('להקריא תשובות בשיחה בקול', 'Read answers aloud in a voice conversation'), st.voice.local ? T('זיהוי הדיבור רץ במחשב הזה; שום הקלטה לא יוצאת ממנו', 'Speech recognition runs on this computer; no recording leaves it') : T('במחשב הזה אין מנוע לזיהוי דיבור', 'There is no speech engine on this computer'), sw(c.voice.speak !== false, () => set({ voice: { speak: c.voice.speak === false } }), T('הקראה', 'Read aloud'))),
      st.voice.voices?.length ? row(T('הקול של הסוכן', 'The agent\'s voice'), T('הקולות של WitBox, רצים במחשב הזה', 'WitBox\'s voices, running on this computer'), seg(st.voice.voices.map((v) => [v.id, S.lang === 'en' ? v.name : v.nameHe]), st.voice.name, (v) => set({ voice: { name: v } }))) : null),
    h('div', { class: 'sgt' }, T('פרטיות', 'Privacy')),
    group(row(T('משימות מקומיות', 'Local tasks'), T('בקשה לא נשלחת למודל בענן או למכשיר אחר בלי אישור שלך', 'A request does not go to a cloud model or another device without your approval'), sw(!!c.ui.localOnly, () => set({ localOnly: !c.ui.localOnly }), T('משימות מקומיות', 'Local tasks')))),
    shell && shellPrefs && [h('div', { class: 'sgt' }, T('אווטאר על המסך', 'Avatar on the screen')),
      group(row(T('להציג אווטאר קטן על המסך', 'Show a small avatar on the screen'), T('אפשר להזיז אותו. לחיצה פותחת מיקרופון או צ׳אט לידו.', 'It can be moved. A click opens the microphone or a chat next to it.'), sw(shellPrefs.avatar, () => { shellPrefs.avatar = !shellPrefs.avatar; shell.send('set-avatar', shellPrefs.avatar); renderSettings(true); }, T('אווטאר', 'Avatar'))))],
    h('p', { class: 'tiny', style: { margin: '18px 4px' } }, `WitMesh ${st.version} · ${st.platform.os} ${st.platform.arch}`)];
}

// ---- first run ---------------------------------------------------------------------------------------------------------------------------------------------------------
export function setupView(done) {
  const st = V.st, ent = st.enterprise; let name, role, ack, mode = 'basic', server = false, cards;
  if (ent.managed && !st.privileges.canAdmin) return h('div', { class: 'setup' }, avatar(me(), 'lg'), h('h1', {}, T('מחשב ארגוני', 'Organisation computer')), h('p', {}, T('המחשב הזה שייך לארגון. רק אדמיניסטרטור יכול להתקין בו את WitMesh.', 'This computer belongs to an organisation. Only an administrator can install WitMesh on it.')));
  const opt = (id, title, text) => h('button', { class: 'opt' + (mode === id ? ' on' : ''), role: 'radio', onclick: () => { mode = id; draw(); } }, h('i', { class: 'rd' }), h('div', {}, h('b', {}, title), h('small', {}, text)));
  const draw = () => cards.replaceChildren(
    opt('basic', T('הרשאות בסיסיות (מומלץ)', 'Basic permissions (recommended)'), T('שואל אותך לפני מחיקה, שליחה, תשלום, התקנה ושינוי הגדרות מערכת.', 'Asks you before deleting, sending, paying, installing and changing system settings.')),
    opt('full', T('הרשאות מלאות', 'Full permissions'), T('עובד חופשי ושואל רק לפני פעולה שאי אפשר לבטל.', 'Works freely and asks only before an action that cannot be undone.')),
    opt('custom', T('לפי בחירת המשתמש', 'Custom'), T('מתחילים מהבסיסיות, ובוחרים כל הרשאה בנפרד בהגדרות.', 'Starts from Basic; each permission is then chosen on its own in Settings.')));
  const el = h('div', { class: 'setup' }, face('idle', 104), braid('idle', 380, 60), h('h1', {}, T('ברוכים הבאים ל-WitMesh', 'Welcome to WitMesh')), h('p', {}, T('סוכן AI שמותקן על המחשב הזה ועובד עליו.', 'An AI agent installed on this computer, working on it.')),
    ent.managed && h('div', { class: 'ask pending', style: { maxWidth: 'none', marginBottom: '12px' } }, h('b', {}, T('אזהרה: מחשב ארגוני', 'Warning: organisation computer')), h('div', { class: 'sum' }, T('המחשב הזה מנוהל על ידי ארגון. סוכן שעובד עליו יכול להגיע למידע של הארגון. מתקינים רק אם מותר לך.', "This computer is managed by an organisation. An agent working on it can reach the organisation's data. Install only if you are allowed to.")), h('label', { class: 'row small' }, ack = h('input', { type: 'checkbox' }), T('אני אדמיניסטרטור ומותר לי להתקין', 'I am an administrator and I am allowed to install'))),
    h('div', { class: 'grid2' }, h('div', {}, h('label', { class: 'f' }, T('שם המכשיר', 'Device name')), name = h('input', { class: 'in', value: st.config.device.name, dir: 'auto' })),
      h('div', {}, h('label', { class: 'f' }, T('תפקיד הסוכן', 'Agent role')), role = h('select', { class: 'in', onchange: () => { server = role.value === 'server'; } }, Object.entries(st.roles).map(([id, r]) => h('option', { value: id }, r[S.lang]))))),
    h('label', { class: 'f' }, T('הרשאות', 'Permissions')), cards = h('div', { role: 'radiogroup' }),
    h('div', { class: 'row', style: { marginTop: '14px' } }, h('button', { class: 'btn primary', style: { flex: 1, padding: '11px' }, onclick: guard(async () => { await api('/api/setup', { name: name.value, role: role.value, kind: server ? 'server' : 'desktop', permissions: { mode }, lang: st.config.lang, enterpriseAck: !!ack?.checked }); await done(); }) }, T('התחל', 'Start')),
      h('button', { class: 'btn', onclick: guard(async () => { await api('/api/settings', { lang: st.config.lang === 'en' ? 'he' : 'en' }); location.reload(); }) }, st.config.lang === 'en' ? 'עברית' : 'English')));
  draw(); return el;
}
