// Android: what the agent cannot do from inside a Node process is done by the app around it (android/), which listens on
// loopback for this process only. The agent calls it with one request per action: open an app, show the fingerprint
// prompt, read or act on the screen (the accessibility service of the ADB and root editions), drive the agent's own
// browser view, speak, read the phone's messages. Nothing here is reachable from outside the phone.
//   WITMESH_ANDROID_BRIDGE  http://127.0.0.1:<port>   WITMESH_ANDROID_TOKEN  the secret of this run
//   WITMESH_ANDROID_EDITION regular | adb | root      (which of the three packages this is)
import { spawnSync } from 'node:child_process';

export const ANDROID = process.platform === 'android' || !!process.env.WITMESH_ANDROID_BRIDGE;
export const EDITION = ['adb', 'root'].includes(process.env.WITMESH_ANDROID_EDITION) ? process.env.WITMESH_ANDROID_EDITION : 'regular';
const BRIDGE = () => process.env.WITMESH_ANDROID_BRIDGE || '', TOKEN = () => process.env.WITMESH_ANDROID_TOKEN || '';

/** One action of the app. → what it answered (an object); throws with the app's words when it refused or failed. */
export async function call(action, args = {}, { timeout = 30000, signal } = {}) {
  if (!BRIDGE()) throw new Error('this needs the WitMesh app on the phone');
  const sig = signal ? AbortSignal.any([signal, AbortSignal.timeout(timeout)]) : AbortSignal.timeout(timeout);
  let r; try { r = await fetch(BRIDGE() + '/call', { method: 'POST', headers: { 'content-type': 'application/json', 'x-wm-bridge': TOKEN() }, body: JSON.stringify({ action, args }), signal: sig }); }
  catch (e) { if (signal?.aborted) throw Object.assign(new Error('stopped'), { name: 'AbortError' }); throw new Error(e.name === 'TimeoutError' ? 'the phone did not answer in time' : 'the WitMesh app did not answer: ' + e.message); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.ok === false) throw Object.assign(new Error(String(j.error || 'the app refused (' + r.status + ')')), { code: j.code || '' });
  return j;
}

// What does not change while the app runs (asked once, when the agent starts): the phone, its Android version, whether an
// organisation manages it, and what this edition was given.
let info = { model: 'Android', release: '', sdk: 0, managed: false, signs: [], biometric: false, credential: false };
export async function init() { if (!ANDROID || !BRIDGE()) return info; try { info = { ...info, ...(await call('info', {}, { timeout: 10000 })) }; } catch {} return info; }
export const device = () => info;

/** What the app holds right now: is the screen service on, may it reach all files, is the phone rooted and did the person grant it. */
export async function state() { try { return await call('state', {}, { timeout: 8000 }); } catch { return { accessibility: false, allFiles: false, notifications: false, mic: false }; } }

// ---- root (the root edition, on a phone the person rooted themself) ------------------------------------------------------
let su = null;
/** Is there a working `su` and did the person's root manager grant it to this app? Asked once per run (it may show the manager's own prompt). */
export function rooted(fresh = false) {
  if (EDITION !== 'root') return false;
  if (su != null && !fresh) return su;
  const r = spawnSync('su', ['-c', 'id -u'], { encoding: 'utf8', timeout: 20000 });
  return (su = r.status === 0 && String(r.stdout).trim() === '0');
}
