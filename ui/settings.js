// Everything that is not the conversation: opened by the gear, laid out like WitBox's settings (a list of sections, and
// the section next to it; in a narrow window the list first, then the section).
import { S, T, h, icon, ibtn, api, toast, avatar, confirmDlg, promptDlg, applyPrefs, setSwitch } from './ui.js';
import { V, shell, guard, refresh, when, me, withAuth } from './base.js';
import { qrMatrix } from './qr.js';
import { renderMsgs, loadConv, setConv, toBottom } from './app.js';

let root = null, cat = null, data = { memory: null, routines: [], convs: [] }, draft = null, shellPrefs = null, totpInfo = null, filter = {};
const CATS = () => [['chats', 'chat', T('שיחות', 'Conversations')], ['models', 'spark', T('מודלים וחשבונות', 'Models and accounts')], ['perms', 'shield', T('הרשאות', 'Permissions')], ['memory', 'brain', T('זיכרון', 'Memory')],
  ['tasks', 'clock', T('משימות מתוזמנות', 'Scheduled tasks')], ['devices', 'devices', T('מכשירים', 'Devices')], ['witbox', 'plug', 'WitBox'], ['general', 'gear', T('כללי', 'General')]];
const wide = () => innerWidth > 820;
const sw = (on, onclick, label) => setSwitch(h('button', { class: 'sw', role: 'switch', 'aria-label': label, onclick }), on);
const seg = (opts, val, pick, cls = '') => h('div', { class: 'seg ' + cls }, opts.map(([v, l, dis]) => h('button', { class: v === val ? 'on' : '', disabled: !!dis, onclick: () => pick(v) }, l)));
const group = (...rows) => h('div', { class: 'sgroup' }, rows);
const row = (title, sub, ...right) => h('div', { class: 'srow' }, h('div', { class: 'grow' }, h('div', {}, title), sub && h('div', { class: 'tiny' }, sub)), right);
const act = (fn) => guard(async (...a) => { await fn(...a); await refresh(); await load(); renderSettings(true); renderMsgs(); });

async function load() {
  if (cat === 'memory') data.memory = await api('/api/memory');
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
  const nav = h('nav', { class: 'snav' }, cats.map(([id, ic, label]) => h('button', { class: id === cat ? 'on' : '', onclick: guard(async () => { cat = id; draft = null; await load(); renderSettings(true); }) }, icon(ic), label,
    id === 'memory' && st.conflicts.length ? h('span', { class: 'badge', style: { marginInlineStart: 'auto' } }, String(st.conflicts.length)) : null)));
  const content = h('div', { class: 'scontent' }, cat ? ({ chats, models, perms, memory, tasks, devices, witbox, general }[cat])() : null);
  const next = h('div', { id: 'set' }, head, h('div', { class: 'settings' + (cat ? ' has-cat' : '') }, nav, content));
  if (root) root.replaceWith(next); else document.body.append(next);
  root = next; content.scrollTop = scroll;
}

// ---- conversations ---------------------------------------------------------------------------------------------------------------
function chats() {
  const open = (id) => guard(async () => { setConv(id); await loadConv(); close(); renderMsgs(); toBottom(); })();
  const mine = data.convs.filter((c) => !/^(routine_|peer_)/.test(c.id)), other = data.convs.filter((c) => /^(routine_|peer_)/.test(c.id));
  const item = (c) => h('div', { class: 'srow' }, h('button', { class: 'grow', style: { textAlign: 'start' }, onclick: () => open(c.id) }, h('div', { dir: 'auto', style: { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } }, c.title), h('div', { class: 'tiny' }, when(c.at) + (c.id === V.conv ? ' · ' + T('פתוחה עכשיו', 'open now') : ''))),
    ibtn('trash', T('מחק', 'Delete'), async () => { if (!await confirmDlg(T('למחוק את השיחה?', 'Delete this conversation?'), T('מחק', 'Delete'), true)) return; await act(async () => { await api('/api/conversation/delete', { id: c.id }); if (c.id === V.conv) { setConv(null); await loadConv(); } })(); }));
  return [h('h2', {}, T('שיחות', 'Conversations')),
    h('button', { class: 'btn acc', style: { marginBottom: '14px' }, onclick: () => open(null) }, icon('plus'), T('שיחה חדשה', 'New conversation')),
    mine.length ? group(mine.map(item)) : h('p', { class: 'lead' }, T('עדיין אין שיחות.', 'No conversations yet.')),
    other.length ? [h('div', { class: 'sgt' }, T('משימות מתוזמנות ועבודה ממכשירים אחרים', 'Scheduled tasks and work from other devices')), group(other.map(item))] : null];
}

// ---- models and accounts ----------------------------------------------------------------------------------------------------------------
const LEVEL = () => ({ 1: T('מהיר', 'fast'), 2: T('רגיל', 'standard'), 3: T('חזק', 'strong'), 4: T('החזק ביותר', 'strongest') });
function models() {
  const st = V.st, m = st.models, auto = m.mode === 'auto', accounts = st.config.accounts, lv = LEVEL();
  const choice = (b) => act(() => api('/api/provider/choice', b))();
  const accountCard = (a) => {
    const f = (filter[a.id] || '').toLowerCase(), on = new Set(a.on), sorted = [...a.models].sort((x, y) => (on.has(y) - on.has(x)) || ((a.ratings[y] || 0) - (a.ratings[x] || 0)));
    const shown = sorted.filter((x) => !f || x.toLowerCase().includes(f)), cut = shown.slice(0, f ? 60 : 12);
    let add;
    return h('div', { class: 'card' },
      h('div', { class: 'row', style: { marginBottom: '6px' } }, h('div', { class: 'grow' }, h('b', {}, a.kind === 'claude-code' ? T('חשבון Claude (דרך Claude Code)', 'Claude account (through Claude Code)') : a.name), h('div', { class: 'tiny' }, (a.local ? T('מקומי, על המחשב הזה', 'local, on this computer') : T('ענן', 'cloud')) + ' · ' + a.models.length + ' ' + T('מודלים', 'models'))),
        h('button', { class: 'btn sm', title: T('לשאול את החשבון שוב אילו מודלים יש בו', 'Ask the account again which models it has'), onclick: guard(async (e) => { e.currentTarget.disabled = true; try { const r = await api('/api/provider/refresh', { account: a.id }); toast(T(`הרשימה עודכנה: ${r.models.length} מודלים`, `List updated: ${r.models.length} models`)); } finally { await refresh(); renderSettings(true); } }) }, icon('refresh'), T('רענן רשימה', 'Refresh list')),
        h('button', { class: 'btn sm danger', onclick: async () => { if (await confirmDlg(T('לנתק את החשבון הזה מהמכשיר?', 'Disconnect this account from this device?'), T('נתק', 'Disconnect'), true)) act(() => api('/api/provider/disconnect', { account: a.id }))(); } }, T('נתק', 'Disconnect'))),
      a.models.length > 12 && h('input', { class: 'in', style: { margin: '4px 0 6px' }, placeholder: T('חיפוש מודל…', 'Find a model…'), value: filter[a.id] || '', dir: 'ltr', oninput: (e) => { filter[a.id] = e.target.value; const pos = e.target.selectionStart; renderSettings(true); const n = root.querySelector(`input[data-f="${a.id}"]`); n?.focus(); n?.setSelectionRange(pos, pos); }, 'data-f': a.id }),
      cut.map((name) => { const ref = a.id + ':' + name; return h('div', { class: 'mrow' },
        auto ? sw(on.has(name), () => choice({ on: { account: a.id, model: name, on: !on.has(name) } }), name) : h('button', { class: 'pick' + (m.current === ref ? ' on' : ''), role: 'radio', 'aria-checked': m.current === ref, 'aria-label': name, onclick: () => choice({ current: ref }) }),
        h('span', { class: 'nm' }, name), h('span', { class: 'pill' + (a.ratings[name] >= 3 ? ' acc' : '') }, lv[a.ratings[name]] || lv[2])); }),
      shown.length > cut.length && h('div', { class: 'tiny', style: { padding: '8px 0 0' } }, T(`ועוד ${shown.length - cut.length}. אפשר לחפש לפי שם.`, `and ${shown.length - cut.length} more. Search by name.`)),
      h('div', { class: 'row', style: { marginTop: '10px' } }, add = h('input', { class: 'in', dir: 'ltr', placeholder: T('להוסיף מודל לפי שם', 'Add a model by name') }), h('button', { class: 'btn sm', onclick: () => { if (add.value.trim()) choice({ add: { account: a.id, model: add.value.trim() } }); } }, T('הוסף', 'Add'))));
  };
  return [h('h2', {}, T('מודלים וחשבונות', 'Models and accounts')),
    accounts.length ? [seg([['auto', T('אוטומטי', 'Automatic')], ['manual', T('ידני', 'Manual')]], m.mode, (v) => choice({ mode: v }), 'acc'),
      h('p', { class: 'lead', style: { marginTop: '10px' } }, auto ? T('לכל בקשה נבחר המודל עם הדירוג הגבוה ביותר לסוג העבודה שלה, מתוך המודלים שמסומנים כאן בכל החשבונות. אם מודל נכשל, הבקשה עוברת למודל הבא בתור, קודם מחשבון אחר.', 'Each request goes to the model rated highest for its kind of work, out of the models switched on here in every account. If a model fails, the request moves to the next best one, first from another account.')
        : T('כל הבקשות הולכות למודל שנבחר כאן.', 'Every request goes to the model chosen here.')),
      accounts.map(accountCard)] : h('p', { class: 'lead' }, T('עדיין לא מחובר חשבון. מחברים כאן, במכשיר הזה: המפתח נשמר מוצפן במחשב ולא עובר למכשירים אחרים.', 'No account is connected yet. Connect one here, on this device: the key is stored encrypted on this computer and never goes to other devices.')),
    connectCard()];
}
function connectCard() {
  const st = V.st; let prov, key, url, ccBox, keyL, urlL;
  const catOf = () => st.catalog.find((x) => x.id === prov.value);
  const ccFill = async () => {
    ccBox.replaceChildren(h('p', { class: 'muted small' }, T('בודק את Claude Code…', 'Checking Claude Code…')));
    let s; try { s = await api('/api/provider/claude-code'); } catch { s = { installed: false, signedIn: false }; }
    ccBox.replaceChildren(
      h('p', { class: 'small' }, T('WitMesh עובד דרך Claude Code הרשמי שמותקן במחשב הזה, עם חשבון ה-Claude שמחובר בו. ההתחברות לחשבון נעשית בתוך Claude Code עצמו: WitMesh לא מציג כניסה לחשבון, ולא קורא, שומר או מעביר את פרטי החיבור.', 'WitMesh works through the official Claude Code installed on this computer, with the Claude account signed in there. You sign in inside Claude Code itself: WitMesh shows no account sign-in and never reads, stores or passes on the sign-in details.')),
      !s.installed ? h('p', { class: 'small' }, h('b', {}, T('Claude Code לא מותקן במחשב הזה. ', 'Claude Code is not installed on this computer. ')), T('מתקינים אותו מהאתר הרשמי: ', 'Install it from the official site: '), h('a', { href: 'https://claude.com/product/claude-code', target: '_blank', rel: 'noreferrer' }, 'claude.com/product/claude-code'))
        : s.signedIn ? h('p', { class: 'small' }, h('span', { class: 'pill ok' }, T('Claude Code מחובר לחשבון', 'Claude Code is signed in')), ' ', T('לוחצים "חבר ובדוק".', 'Press "Connect and test".'))
          : h('p', { class: 'small' }, h('b', {}, T('Claude Code מותקן, אבל לא מחובר לחשבון. ', 'Claude Code is installed but not signed in. ')), T('פותחים את Claude Code, מתחברים שם, וחוזרים לכאן.', 'Open Claude Code, sign in there, and come back here.')),
      h('div', { class: 'row wrap' },
        s.installed && !s.signedIn && h('button', { class: 'btn sm', onclick: guard(async () => { const r = await api('/api/provider/claude-code/signin', {}); toast(r.opened ? T('Claude Code נפתח בחלון נפרד. מתחברים שם.', 'Claude Code opened in its own window. Sign in there.') : T('פותחים מסוף, מריצים claude ומתחברים עם ‎/login.', 'Open a terminal, run claude and sign in with /login.'), 6000); }) }, T('פתח את Claude Code להתחברות', 'Open Claude Code to sign in')),
        h('button', { class: 'btn sm', onclick: () => ccFill() }, T('בדוק שוב', 'Check again'))));
  };
  const fill = () => { const x = catOf(), cc = !!x.viaClaudeCode; url.value = x.baseUrl || ''; keyL.hidden = key.hidden = x.local || cc; urlL.hidden = url.hidden = cc || (!!x.baseUrl && !x.local && x.id !== 'custom'); ccBox.hidden = !cc; if (cc) ccFill(); };
  const el = h('div', { class: 'card' }, h('h3', {}, T('חיבור חשבון', 'Connect an account')),
    h('label', { class: 'f' }, T('ספק', 'Provider')), prov = h('select', { class: 'in', onchange: () => fill() }, st.catalog.map((x) => h('option', { value: x.id }, x.viaClaudeCode ? T('חשבון Claude (דרך Claude Code)', x.name) : x.name))),
    keyL = h('label', { class: 'f' }, T('מפתח API', 'API key')), key = h('input', { class: 'in', type: 'password', autocomplete: 'off', dir: 'ltr' }),
    urlL = h('label', { class: 'f' }, T('כתובת', 'Address')), url = h('input', { class: 'in', type: 'text', dir: 'ltr' }),
    ccBox = h('div', { hidden: true, style: { marginTop: '10px' } }),
    h('div', { class: 'row', style: { marginTop: '12px' } }, h('button', { class: 'btn primary', onclick: guard(async (e) => { const b = e.currentTarget; b.disabled = true; try { const r = await api('/api/provider/connect', { id: prov.value, apiKey: key.value, baseUrl: url.value }); toast(T(`מחובר. נמצאו ${r.models.length} מודלים.`, `Connected. ${r.models.length} models found.`), 5000); key.value = ''; await refresh(); renderSettings(true); renderMsgs(); } finally { b.disabled = false; } }) }, T('חבר ובדוק', 'Connect and test'))));
  if (!st.config.accounts.some((a) => a.kind === 'claude-code')) prov.value = 'claude-code';
  setTimeout(fill, 0); return el;
}

// ---- permissions: three modes; only the third is chosen permission by permission ---------------------------------------------------------------
const ASK = () => [['delete', T('מחיקת קבצים', 'Deleting files')], ['send', T('שליחת הודעות ומידע החוצה', 'Sending messages and data out')], ['pay', T('תשלומים', 'Payments')], ['install', T('התקנת תוכנה', 'Installing software')], ['system', T('שינוי הגדרות מערכת', 'Changing system settings')]];
function perms() {
  const st = V.st, c = st.config;
  draft ||= { dirty: false, mode: c.permissions.mode, custom: JSON.parse(JSON.stringify(c.permissions.custom)), inbound: { ...c.inbound }, role: c.device.role, kind: c.device.kind };
  const d = draft, touch = (fn) => () => { fn(); d.dirty = true; renderSettings(true); };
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
    seg([['user', T('משתמש רגיל', 'Regular user')], ['admin', T('אדמיניסטרטור', 'Administrator'), !st.levels.admin], ['root', T('root: מצב מסוכן', 'root: dangerous mode'), !st.levels.root]], d.custom.osLevel, (v) => touch(() => { d.custom.osLevel = v; })()),
    h('p', { class: 'tiny', style: { margin: '6px 4px 0' } }, !st.levels.admin ? T('למשתמש הזה אין הרשאות מנהל במחשב, ולכן אי אפשר לבחור רמה גבוהה יותר.', 'This user has no administrator rights on this computer, so a higher level cannot be chosen.') : d.custom.osLevel === 'root' ? T('מצב מסוכן: פקודות מנהל רצות בלי לשאול בכל פעם.', 'Dangerous mode: administrator commands run without asking each time.') : d.custom.osLevel === 'admin' ? T('פקודת מנהל שואלת אותך בכל פעם.', 'An administrator command asks you each time.') : T('שום דבר לא רץ כמנהל.', 'Nothing runs as administrator.')),
    h('div', { class: 'sgt' }, T('לשאול אותי לפני', 'Ask me before')),
    group(ASK().map(([k, label]) => row(label, null, sw(d.custom.ask[k] !== false, touch(() => { d.custom.ask[k] = d.custom.ask[k] === false; }), label))), row(T('פעולה שאי אפשר לבטל', 'An action that cannot be undone'), T('תמיד שואל', 'Always asks'), h('span', { class: 'pill ok' }, T('תמיד', 'always')))),
    h('div', { class: 'sgt' }, T('כלים שמותר לסוכן להשתמש בהם', 'Tools the agent may use')),
    h('div', { class: 'chips2' }, h('button', { class: d.custom.tools.length ? '' : 'on', style: { direction: 'inherit' }, onclick: touch(() => { d.custom.tools = []; }) }, T('כל הכלים', 'All tools')),
      st.tools.map((t) => h('button', { class: d.custom.tools.includes(t.name) ? 'on' : '', title: t.description, onclick: touch(() => { const s = new Set(d.custom.tools); s.has(t.name) ? s.delete(t.name) : s.add(t.name); d.custom.tools = [...s]; }) }, t.name))),
    h('div', { class: 'grid2', style: { marginTop: '6px' } },
      h('div', {}, h('label', { class: 'f' }, T('תוכנות מותרות (ריק = הכול)', 'Allowed programs (empty = all)')), apps = h('textarea', { class: 'in', dir: 'ltr', style: { minHeight: '64px' }, placeholder: 'git, python, code', oninput: () => { d.custom.apps = apps.value.split(/[,\n]/).map((x) => x.trim()).filter(Boolean); d.dirty = true; } }, d.custom.apps.join(', '))),
      h('div', {}, h('label', { class: 'f' }, T('תיקיות מותרות (אחת בשורה; ריק = הכול)', 'Allowed folders (one per line; empty = all)')), folders = h('textarea', { class: 'in', dir: 'ltr', style: { minHeight: '64px' }, oninput: () => { d.custom.folders = folders.value.split('\n').map((x) => x.trim()).filter(Boolean); d.dirty = true; } }, d.custom.folders.join('\n'))))];
  return [h('h2', {}, T('הרשאות', 'Permissions')), h('p', { class: 'lead' }, T('רק אתה משנה הרשאות. הסוכן לא יכול להעלות לעצמו הרשאות, וכל שינוי כאן דורש אימות.', 'Only you change permissions. The agent cannot raise its own, and every change here is confirmed.')),
    h('div', { role: 'radiogroup' },
      opt('basic', T('בסיסיות', 'Basic'), T('משתמש רגיל. שואל אותך לפני מחיקה, שליחה, תשלום, התקנה ושינוי הגדרות מערכת. מומלץ.', 'A regular user. Asks you before deleting, sending, paying, installing and changing system settings. Recommended.')),
      opt('full', T('מלאות', 'Full'), T('עובד חופשי ושואל רק לפני פעולה שאי אפשר לבטל.', 'Works freely and asks only before an action that cannot be undone.') + (st.levels.admin ? T(' פקודת מנהל שואלת בכל פעם.', ' An administrator command asks each time.') : '')),
      opt('custom', T('לפי בחירת המשתמש', 'Custom'), T('בוחרים כל הרשאה בנפרד.', 'Choose each permission on its own.'))),
    custom,
    h('div', { class: 'sgt' }, T('מה מותר למכשירים אחרים ול-WitBox לבקש מכאן', 'What other devices and WitBox may ask of this one')),
    group(row(T('שאלות לזיכרון', 'Memory questions'), T('רק ידע על המשתמש; ידע של המכשיר נשאר כאן', 'Knowledge about the user only; device knowledge stays here'), sw(d.inbound.memory, touch(() => { d.inbound.memory = !d.inbound.memory; }), T('שאלות לזיכרון', 'Memory questions'))),
      row(T('עבודה', 'Work'), null, seg([['ask', T('באישור כאן', 'With a yes here')], ['allow', T('מותר', 'Allowed')], ['deny', T('אסור', 'Not allowed')]], d.inbound.tasks, (v) => touch(() => { d.inbound.tasks = v; })()))),
    h('div', { class: 'sgt' }, T('הסוכן במכשיר הזה', 'The agent on this device')),
    group(row(T('תפקיד', 'Role'), T('קובע איזה ידע עובר לכאן ממכשירים אחרים', 'Decides which knowledge comes here from other devices'), h('select', { class: 'in', style: { width: 'auto' }, onchange: (e) => { d.role = e.target.value; d.dirty = true; } }, Object.entries(st.roles).map(([id, r]) => h('option', { value: id, selected: id === d.role }, r[S.lang])))),
      row(T('סוג המכשיר', 'Device kind'), T('שרת רק מקבל עבודה ולא מבקש ממכשירים אחרים', 'A server only receives work and asks nothing of other devices'), seg([['desktop', T('מחשב אישי', 'Personal')], ['server', T('שרת', 'Server')]], d.kind, (v) => touch(() => { d.kind = v; })()))),
    h('div', { class: 'row', style: { margin: '16px 0 0' } }, h('button', { class: 'btn primary', disabled: !d.dirty, onclick: save }, T('שמור', 'Save')), d.dirty && h('button', { class: 'btn', onclick: () => { draft = null; renderSettings(true); } }, T('בטל שינויים', 'Discard')),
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
      row(T('מראה', 'Appearance'), null, seg([['dark', T('כהה', 'Dark')], ['light', T('בהיר', 'Light')], ['system', T('לפי המחשב', 'System')]], localStorage.cbTheme || 'dark', (v) => { localStorage.cbTheme = v; applyPrefs(); renderSettings(true); }))),
    h('div', { class: 'sgt' }, T('קול', 'Voice')),
    group(row(T('להקריא תשובות בשיחה בקול', 'Read answers aloud in a voice conversation'), st.voice.local ? T('זיהוי הדיבור רץ במחשב הזה; שום הקלטה לא יוצאת ממנו', 'Speech recognition runs on this computer; no recording leaves it') : T('במחשב הזה אין מנוע לזיהוי דיבור', 'There is no speech engine on this computer'), sw(c.voice.speak !== false, () => set({ voice: { speak: c.voice.speak === false } }), T('הקראה', 'Read aloud')))),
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
  const el = h('div', { class: 'setup' }, avatar(me(), 'lg'), h('h1', {}, T('ברוכים הבאים ל-WitMesh', 'Welcome to WitMesh')), h('p', {}, T('סוכן AI שמותקן על המחשב הזה ועובד עליו.', 'An AI agent installed on this computer, working on it.')),
    ent.managed && h('div', { class: 'ask pending', style: { maxWidth: 'none', marginBottom: '12px' } }, h('b', {}, T('אזהרה: מחשב ארגוני', 'Warning: organisation computer')), h('div', { class: 'sum' }, T('המחשב הזה מנוהל על ידי ארגון. סוכן שעובד עליו יכול להגיע למידע של הארגון. מתקינים רק אם מותר לך.', "This computer is managed by an organisation. An agent working on it can reach the organisation's data. Install only if you are allowed to.")), h('label', { class: 'row small' }, ack = h('input', { type: 'checkbox' }), T('אני אדמיניסטרטור ומותר לי להתקין', 'I am an administrator and I am allowed to install'))),
    h('div', { class: 'grid2' }, h('div', {}, h('label', { class: 'f' }, T('שם המכשיר', 'Device name')), name = h('input', { class: 'in', value: st.config.device.name, dir: 'auto' })),
      h('div', {}, h('label', { class: 'f' }, T('תפקיד הסוכן', 'Agent role')), role = h('select', { class: 'in', onchange: () => { server = role.value === 'server'; } }, Object.entries(st.roles).map(([id, r]) => h('option', { value: id }, r[S.lang]))))),
    h('label', { class: 'f' }, T('הרשאות', 'Permissions')), cards = h('div', { role: 'radiogroup' }),
    h('div', { class: 'row', style: { marginTop: '14px' } }, h('button', { class: 'btn primary', style: { flex: 1, padding: '11px' }, onclick: guard(async () => { await api('/api/setup', { name: name.value, role: role.value, kind: server ? 'server' : 'desktop', permissions: { mode }, lang: st.config.lang, enterpriseAck: !!ack?.checked }); await done(); }) }, T('התחל', 'Start')),
      h('button', { class: 'btn', onclick: guard(async () => { await api('/api/settings', { lang: st.config.lang === 'en' ? 'he' : 'en' }); location.reload(); }) }, st.config.lang === 'en' ? 'עברית' : 'English')));
  draw(); return el;
}
