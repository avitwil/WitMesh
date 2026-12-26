// What the chat window and the settings share: the state read from the agent, and proving it is the user.
import { S, T, h, api, toast, modal } from './ui.js';

export const V = { st: null, view: new URLSearchParams(location.search).get('view') || 'main', conv: null, items: [], running: false, live: '', status: '', model: '', set: null };
export const shell = window.witmesh || null; // the program's own window (app/preload.cjs); absent in a plain browser
export const guard = (fn) => async (...a) => { try { return await fn(...a); } catch (e) { toast(e.message, 5000); } };
export const when = (t) => (t ? new Date(t).toLocaleString(S.lang === 'en' ? 'en-GB' : 'he-IL', { dateStyle: 'short', timeStyle: 'short' }) : '');
export const me = () => ({ id: V.st?.config.device.id || 'witmesh', name: V.st?.config.device.name || 'WitMesh', color: '#d97757', shape: 'squircle' });

export async function refresh() {
  V.st = await api('/api/state'); S.lang = V.st.config.lang === 'en' ? 'en' : 'he';
  S.android = V.st.platform?.os === 'android'; document.documentElement.dataset.os = V.st.platform?.os || '';
  document.documentElement.lang = S.lang; document.documentElement.dir = S.lang === 'en' ? 'ltr' : 'rtl';
  return V.st;
}

// ---- proving it is the user (for a change of permissions) --------------------------------------------------------------------
// One device: the computer's password or fingerprint. More than one: a code from the authenticator app (and then a yes
// on another device, which the agent asks for by itself).
export function askAuth(title, { haveCode = false } = {}) {
  const st = V.st, many = st.manyDevices && st.config.security.totp;
  if (many && haveCode) return Promise.resolve({});
  if (!many && !st.authMethods.password) return new Promise((resolve) => { // a phone: Android asks for the fingerprint (or the screen lock) itself
    let done = false; const end = (v) => { if (done) return; done = true; resolve(v); close(); };
    const sheet = h('div', { class: 'sheet', style: { width: 'min(440px,100%)' } },
      h('div', { class: 'body' }, h('p', { style: { margin: '4px 0 8px', fontSize: '16px', fontWeight: 600 } }, title),
        h('p', { class: 'muted small' }, T('כדי לשנות הרשאות הטלפון בודק שזה אתה: טביעת אצבע, ואם לא הוגדרה, נעילת המסך.', 'To change permissions the phone checks it is you: your fingerprint, or the screen lock where none is set up.'))),
      h('div', { class: 'foot' }, h('button', { type: 'button', class: 'btn', onclick: () => end(null) }, T('ביטול', 'Cancel')),
        h('button', { type: 'button', class: 'btn primary', onclick: () => end({ method: 'biometric' }) }, T('אישור בטביעת אצבע', 'Confirm with fingerprint'))));
    const close = modal(sheet, { onclose: () => end(null) });
  });
  return new Promise((resolve) => {
    let field, done = false; const end = (v) => { if (done) return; done = true; resolve(v); close(); };
    const form = h('form', { class: 'sheet', style: { width: 'min(440px,100%)' }, onsubmit: (e) => { e.preventDefault(); end(many ? { code: field.value.trim() } : { method: 'password', password: field.value }); } },
      h('div', { class: 'body' }, h('p', { style: { margin: '4px 0 8px', fontSize: '16px', fontWeight: 600 } }, title),
        many ? [h('p', { class: 'muted small' }, T('יש יותר ממכשיר אחד: צריך קוד מאפליקציית האימות, ואחריו אישור ממכשיר אחר שלך.', 'There is more than one device: a code from your authenticator app is needed, and then a yes on another of your devices.')),
          h('label', { class: 'f' }, T('קוד בן 6 ספרות', '6-digit code')), field = h('input', { class: 'in', type: 'text', inputMode: 'numeric', autocomplete: 'one-time-code', maxLength: 6, required: true, dir: 'ltr' })]
          : [h('p', { class: 'muted small' }, T('כדי לשנות הרשאות המחשב בודק שזה אתה: סיסמת המחשב' + (st.authMethods.biometric ? ' או טביעת אצבע.' : '.'), "To change permissions the computer checks it is you: the computer's password" + (st.authMethods.biometric ? ' or a fingerprint.' : '.'))),
            h('label', { class: 'f' }, T('סיסמת המחשב', "The computer's password")), field = h('input', { class: 'in', type: 'password', autocomplete: 'current-password', required: true, dir: 'ltr' })]),
      h('div', { class: 'foot' }, h('button', { type: 'button', class: 'btn', onclick: () => end(null) }, T('ביטול', 'Cancel')),
        !many && st.authMethods.biometric && h('button', { type: 'button', class: 'btn', onclick: () => end({ method: 'biometric' }) }, T('טביעת אצבע', 'Fingerprint')),
        h('button', { class: 'btn primary' }, T('המשך', 'Continue'))));
    const close = modal(form, { onclose: () => end(null) });
    setTimeout(() => field.focus(), 40);
  });
}
/** Ask who it is, then run call(auth). → true when it went through. */
export async function withAuth(title, call, opts) {
  const auth = await askAuth(title, opts); if (!auth) return false;
  if (V.st.manyDevices) toast(T('ממתין לאישור במכשיר אחר…', 'Waiting for a yes on another device…'), 20000);
  try { await call(auth); toast(T('נשמר', 'Saved')); await refresh(); return true; } catch (e) { toast(e.message, 6000); return false; }
}
