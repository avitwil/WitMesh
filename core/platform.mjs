// Everything that differs between Windows and Linux lives here, so the rest of the agent is the same code on both:
// running a command (also elevated), what rights the user really has on this computer, whether the computer belongs to
// an organisation, checking that the person at the keyboard is the computer's user, the recycle bin, opening things.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { WIN, ROOT, DATA, uid } from './store.mjs';
import * as android from './android.mjs';
const AND = android.ANDROID;

const HELPERS = path.join(ROOT, 'core', 'helpers');
const which = (cmd) => { if (AND) { for (const d of String(process.env.PATH || '/system/bin').split(':')) { try { if (d && fs.statSync(path.join(d, cmd)).isFile()) return path.join(d, cmd); } catch {} } return ''; } const r = spawnSync(WIN ? 'where' : 'which', [cmd], { encoding: 'utf8' }); return r.status === 0 ? r.stdout.split(/\r?\n/)[0].trim() : ''; };
export { which };
// PowerShell always gets its script encoded: no quoting rules of cmd or of Node's argument passing can change it.
const psArgs = (script) => ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from("$ProgressPreference='SilentlyContinue'; " + script, 'utf16le').toString('base64')];
const ps = (script, { input, timeout = 20000 } = {}) => spawnSync('powershell.exe', psArgs(script), { encoding: 'utf8', input, timeout, windowsHide: true });

/** Run a program and collect its output. Never throws: { code, out, timedOut }. */
export function run(cmd, args, { cwd, timeout = 120000, input, signal, env, max = 200000, stderr = true } = {}) {
  return new Promise((resolve) => {
    let out = '', done = false, timedOut = false, child;
    const finish = (code) => { if (done) return; done = true; clearTimeout(t); resolve({ code, out: out.length > max ? out.slice(0, max) + '\n… [output cut]' : out, timedOut }); };
    try { child = spawn(cmd, args, { cwd, env: env || process.env, windowsHide: true, detached: !WIN }); } catch (e) { return resolve({ code: -1, out: String(e.message), timedOut: false }); }
    const kill = () => { try { WIN ? spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }) : process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch {} } };
    const t = setTimeout(() => { timedOut = true; kill(); }, timeout);
    signal?.addEventListener('abort', kill, { once: true });
    const add = (d) => { if (out.length <= max) out += d.toString('utf8'); };
    child.stdout.on('data', add); child.stderr.on('data', stderr ? add : () => {});
    child.on('error', (e) => { out += String(e.message); finish(-1); });
    child.on('close', (code) => finish(code ?? -1));
    if (input != null) child.stdin.end(input); else child.stdin.end();
  });
}

// ---- the shell ------------------------------------------------------------------------------------------------------
export const shellName = WIN ? 'PowerShell' : AND ? "the phone's sh (Android's own small shell)" : 'sh';
const shellArgv = (command) => (WIN
  ? ['powershell.exe', psArgs(`${command}; if ($LASTEXITCODE) { exit $LASTEXITCODE }`)]
  : AND ? ['/system/bin/sh', ['-c', command]]
    : [fs.existsSync('/bin/bash') ? '/bin/bash' : '/bin/sh', ['-c', command]]);

export async function shell(command, { cwd, timeout, signal, elevated = false } = {}) {
  if (!elevated || isRoot()) { const [c, a] = shellArgv(command); return run(c, a, { cwd, timeout, signal }); }
  if (AND) { // only the root edition, on a phone the person rooted: the root manager on the phone decides
    if (!android.rooted()) return { code: 126, out: android.EDITION === 'root' ? 'Root is not available: the phone is not rooted, or root was not granted to WitMesh.' : 'This edition of WitMesh has no root access.', timedOut: false };
    return run('su', ['-c', command], { cwd, timeout, signal });
  }
  if (WIN) { // UAC asks the user; the elevated process writes its output to a file we read back
    const outFile = path.join(os.tmpdir(), `witmesh-${uid(6)}.txt`), inner = `& { ${command} } *> '${outFile}'`;
    const enc = Buffer.from(inner, 'utf16le').toString('base64');
    const r = await run('powershell.exe', psArgs(`try { $p = Start-Process powershell.exe -Verb RunAs -Wait -PassThru -WindowStyle Hidden -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-EncodedCommand','${enc}'; exit $p.ExitCode } catch { Write-Output $_.Exception.Message; exit 1223 }`), { cwd, timeout, signal });
    let out = r.out; try { out = fs.readFileSync(outFile, 'utf8').replace(/^\uFEFF/, '') + out; fs.unlinkSync(outFile); } catch {}
    return { ...r, out: r.code === 1223 ? 'The elevation was refused at the Windows prompt.' : out };
  }
  const [sh, a] = shellArgv(command);
  if (spawnSync('sudo', ['-n', 'true']).status === 0) return run('sudo', ['-n', sh, ...a], { cwd, timeout, signal });
  if (which('pkexec') && (process.env.DISPLAY || process.env.WAYLAND_DISPLAY)) return run('pkexec', [sh, ...a], { cwd, timeout, signal }); // the system's own dialog asks for the password
  return { code: 126, out: 'Elevation is not available: sudo needs a password and there is no desktop session for a password dialog.', timedOut: false };
}

// ---- who the user is on this computer --------------------------------------------------------------------------------
export const isRoot = () => (AND ? false : WIN ? ps('exit [int](-not ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator))').status === 0 : process.getuid() === 0);
let privCache = null;
/** { user, isRoot (running elevated now), canAdmin (the user may become administrator on this computer) }. */
export function privileges(fresh = false) {
  if (privCache && !fresh) return privCache;
  if (AND) return (privCache = { user: 'phone', isRoot: false, canAdmin: android.EDITION !== 'regular', edition: android.EDITION, canRoot: android.EDITION === 'root' });
  const user = os.userInfo().username; let canAdmin = false; const root = isRoot();
  if (WIN) canAdmin = root || /S-1-5-32-544/.test(spawnSync('whoami', ['/groups'], { encoding: 'utf8', windowsHide: true }).stdout || '');
  else canAdmin = root || /\b(sudo|wheel|admin)\b/.test(spawnSync('id', ['-nG'], { encoding: 'utf8' }).stdout || '') || spawnSync('sudo', ['-n', 'true']).status === 0;
  return (privCache = { user, isRoot: root, canAdmin });
}
/** May this user choose that level here? user: always · admin and root: only someone who is an administrator. */
// On Android the levels are the three editions: user in every edition; admin (the screen service and the phone's own
// data) in the ADB and root editions; root only in the root edition, on a rooted phone.
export const levelAllowed = (level, p = privileges()) => level === 'user' || (AND ? (level === 'admin' && p.canAdmin) || (level === 'root' && !!p.canRoot) : (level === 'admin' || level === 'root') && p.canAdmin);

// ---- a computer that belongs to an organisation ------------------------------------------------------------------------
let managedSeen = null; // asked of the system once: it does not change while the agent runs, and asking takes a moment
export function enterprise() { return managedSeen ||= enterpriseNow(); }
function enterpriseNow() {
  const signs = [];
  if (process.env.WITMESH_FAKE_ENTERPRISE) return { managed: true, signs: ['test'] };
  if (AND) return { managed: !!android.device().managed, signs: android.device().signs || [] }; // a work profile or a device an organisation owns
  if (WIN) {
    const r = ps(`$c = Get-CimInstance Win32_ComputerSystem; if ($c.PartOfDomain) { "domain:" + $c.Domain }; $d = dsregcmd /status 2>$null | Out-String; if ($d -match 'AzureAdJoined\\s*:\\s*YES') { 'entra' }; if (Get-ChildItem 'HKLM:\\SOFTWARE\\Microsoft\\Enrollments' -ErrorAction SilentlyContinue | Get-ItemProperty | Where-Object { $_.ProviderID -and $_.UPN }) { 'mdm' }`);
    for (const l of (r.stdout || '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean)) signs.push(l);
  } else {
    if (fs.existsSync('/etc/krb5.keytab')) signs.push('kerberos keytab');
    if (fs.existsSync('/etc/sssd/sssd.conf')) signs.push('sssd');
    if (which('realm') && (spawnSync('realm', ['list', '--name-only'], { encoding: 'utf8', timeout: 5000 }).stdout || '').trim()) signs.push('realm');
    for (const f of ['/etc/intune', '/opt/microsoft/intune', '/Library/Managed Preferences']) if (fs.existsSync(f)) signs.push('mdm');
  }
  return { managed: signs.length > 0, signs };
}

// ---- "is the person at the keyboard the computer's user?" ---------------------------------------------------------------
// The agent cannot answer this for the user: it does not know the password and cannot put a finger on a reader.
export function authMethods() {
  if (AND) return { password: false, biometric: true }; // the fingerprint; where none is enrolled Android asks for the screen lock
  if (WIN) return { password: true, biometric: true }; // Windows Hello is tried; where it is not set up the password is asked
  return { password: !!which('python3'), biometric: !!which('fprintd-verify') };
}
/** → { ok, why }. method: 'password' (with the password the user typed) or 'biometric'. */
export async function osAuth({ method = 'password', password = '', reason = 'WitMesh' } = {}) {
  if (process.env.WITMESH_TEST_OSAUTH) return { ok: password === process.env.WITMESH_TEST_OSAUTH, why: 'test' }; // tests only: never set in a real install
  if (AND) { try { const r = await android.call('auth', { reason }, { timeout: 120000 }); return { ok: !!r.verified, why: r.verified ? '' : r.why || 'refused' }; } catch (e) { return { ok: false, why: e.code === 'none' ? 'not-available' : 'refused' }; } }
  if (method === 'biometric') {
    const r = WIN ? await run('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(HELPERS, 'win_auth.ps1'), '-Mode', 'hello', '-Reason', reason], { timeout: 90000 })
      : which('fprintd-verify') ? await run('fprintd-verify', [], { timeout: 60000 }) : { code: 2 };
    return { ok: r.code === 0, why: r.code === 0 ? '' : r.code === 2 ? 'not-available' : 'refused' };
  }
  if (!password) return { ok: false, why: 'empty' };
  const r = WIN ? await run('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(HELPERS, 'win_auth.ps1'), '-Mode', 'password'], { input: password + '\n', timeout: 30000 })
    : await run('python3', ['-I', path.join(HELPERS, 'pam_auth.py')], { input: password + '\n', timeout: 30000 });
  return { ok: r.code === 0, why: r.code === 0 ? '' : r.code === 1 ? 'refused' : 'not-available' };
}

// ---- small things ------------------------------------------------------------------------------------------------------
/** Move to the recycle bin / trash, so a delete can be undone. Throws when the system has no such thing here. */
export async function trash(file) {
  if (AND) { // Android has no recycle bin for an app: the agent keeps its own, inside its data, emptied after 30 days
    const dir = path.join(DATA, 'trash'); fs.mkdirSync(dir, { recursive: true });
    for (const f of fs.readdirSync(dir)) { try { if (Date.now() - fs.statSync(path.join(dir, f)).mtimeMs > 30 * 86400e3) fs.rmSync(path.join(dir, f), { recursive: true, force: true }); } catch {} }
    const dest = path.join(dir, Date.now() + '-' + path.basename(file));
    try { fs.renameSync(file, dest); } catch (e) { if (e.code !== 'EXDEV') throw e; fs.cpSync(file, dest, { recursive: true }); fs.rmSync(file, { recursive: true }); }
    const now = new Date(); try { fs.utimesSync(dest, now, now); } catch {} return;
  }
  if (WIN) {
    const isDir = fs.statSync(file).isDirectory(), q = file.replace(/'/g, "''");
    const r = await run('powershell.exe', psArgs(`Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.FileIO.FileSystem]::${isDir ? 'DeleteDirectory' : 'DeleteFile'}('${q}','OnlyErrorDialogs','SendToRecycleBin')`));
    if (r.code !== 0) throw new Error('recycle bin: ' + r.out.slice(0, 200)); return;
  }
  if (which('gio')) { const r = await run('gio', ['trash', '--', file]); if (r.code === 0) return; }
  const dir = path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), 'Trash');
  fs.mkdirSync(path.join(dir, 'files'), { recursive: true }); fs.mkdirSync(path.join(dir, 'info'), { recursive: true });
  const name = path.basename(file) + '.' + uid(3);
  fs.writeFileSync(path.join(dir, 'info', name + '.trashinfo'), `[Trash Info]\nPath=${encodeURI(file)}\nDeletionDate=${new Date().toISOString().slice(0, 19)}\n`);
  const dest = path.join(dir, 'files', name);
  try { fs.renameSync(file, dest); } catch (e) { if (e.code !== 'EXDEV') throw e; fs.cpSync(file, dest, { recursive: true, preserveTimestamps: true }); fs.rmSync(file, { recursive: true }); } // another disk: copy, then remove
}
/** Open a file, a folder, an address or a program the way a double click would. */
export function openTarget(target, args = []) {
  if (AND) return android.call('open', { target, args }).then((r) => ({ ok: true, ...r }), (e) => ({ ok: false, error: e.message }));
  const child = WIN ? spawn('cmd.exe', ['/c', 'start', '""', target, ...args], { detached: true, stdio: 'ignore', windowsHide: true })
    : args.length || which(target) ? spawn(target, args, { detached: true, stdio: 'ignore' })
      : /^[a-z][a-z0-9+.-]*:|[\\/]|^~/i.test(target) || fs.existsSync(target) ? spawn('xdg-open', [target], { detached: true, stdio: 'ignore' }) : null; // a file, a folder or an address; a bare name that is no program is not handed to the desktop to guess
  if (!child) return Promise.resolve({ ok: false, error: `there is no program called "${target}" on this computer` });
  return new Promise((resolve) => { child.on('error', (e) => resolve({ ok: false, error: e.message })); child.on('spawn', () => { child.unref(); resolve({ ok: true }); }); });
}
export const describe = () => ({ os: AND ? 'android' : WIN ? 'windows' : 'linux', ...(AND ? { edition: android.EDITION, model: android.device().model } : {}), release: os.release(), arch: os.arch(), host: os.hostname(), home: os.homedir(), shell: shellName, node: process.versions.node });
