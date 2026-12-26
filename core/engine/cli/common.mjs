// What every vendor command-line agent needs from this computer: where its program is, a home of its own inside
// WitMesh's data folder, and an environment that holds nothing of WitMesh or of any other provider.
// (WitBox's server/engine/cli/common.mjs, made to run on Windows as well as Linux and macOS.)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { DATA, WIN } from '../../store.mjs';
import { wrap, programOf } from './sandbox.mjs';

const home0 = os.homedir();
/** Folders a vendor's installer puts its program in, besides PATH. */
const places = (ad) => [...String(process.env.PATH || '').split(path.delimiter), path.join(home0, '.local', 'bin'), ...(ad.places?.(home0) || []),
  ...(WIN ? [path.join(process.env.APPDATA || '', 'npm'), path.join(process.env.LOCALAPPDATA || '', 'Programs', ad.bin), path.join(process.env.LOCALAPPDATA || '', ad.bin, 'bin'), path.join(home0, '.' + ad.bin, 'bin')]
    : ['/usr/local/bin', '/opt/homebrew/bin', path.join(home0, '.npm-global', 'bin'), path.join(home0, '.' + ad.bin, 'bin')])];
/** The adapter's program: an explicit override, then where it is installed. → absolute path or null. Looked up, never bundled. */
export function locate(ad) {
  const over = process.env['WITMESH_CLI_' + ad.id.toUpperCase()]; if (over) return fs.existsSync(over) ? over : null;
  if (ad.command) return ad.command().cmd;
  const exts = WIN ? ['.exe', '.cmd', '.bat'] : [''];
  for (const d of places(ad)) for (const x of exts) { if (!d) continue; const f = path.join(d, ad.bin + x); try { if (fs.statSync(f).isFile()) { if (!WIN) fs.accessSync(f, fs.constants.X_OK); return f; } } catch {} }
  return null;
}
// A .cmd shim (npm on Windows) is started through cmd.exe; the arguments here are flags, ids and our own file paths.
export function shell(cmd, args) {
  if (WIN && /\.(cmd|bat)$/i.test(cmd)) return { cmd: process.env.ComSpec || 'cmd.exe', args: ['/d', '/s', '/c', '"' + [cmd, ...args].map((a) => `"${String(a).replace(/"/g, '""')}"`).join(' ') + '"'], verbatim: true };
  return { cmd, args, verbatim: false };
}
const run = (cmd, args, opts = {}) => new Promise((res) => { const s = shell(cmd, args); execFile(s.cmd, s.args, { timeout: 15000, maxBuffer: 4e6, windowsHide: true, windowsVerbatimArguments: s.verbatim, ...opts }, (e, out, err) => res({ code: e ? (typeof e.code === 'number' ? e.code : 1) : 0, out: String(out || ''), err: String(err || '') })); });
/**
 * How one of an agent's commands is started — a run, a question about its state, its sign-in: always through here, so
 * always in the box (sandbox.mjs) where this computer has one. o: { home?, env?, cwd?, socket? } →
 * { cmd, args, opts: { cwd, env }, sandboxed, verbatim }. The agent's program and what its adapter names are all it sees.
 */
export function launch(ad, cmd, args, o = {}) {
  const home = o.home || homeOf(ad.id), e = o.env || env(ad, home), more = ad.sandbox?.(e, cmd, args) || {};
  const w = wrap(cmd, args, { home, env: e, cwd: o.cwd || home, socket: o.socket, program: programOf(cmd), ro: more.ro, rw: more.rw });
  const s = shell(w.cmd, w.args);
  return { cmd: s.cmd, args: s.args, opts: { cwd: w.cwd, env: e }, sandboxed: w.sandboxed, verbatim: s.verbatim };
}
/** Run a short command of the agent to its end. → { code, out, err } */
export function exec(ad, cmd, args, o = {}) { const l = launch(ad, cmd, args, o); return new Promise((res) => execFile(l.cmd, l.args, { timeout: o.timeout || 15000, maxBuffer: 4e6, windowsHide: true, windowsVerbatimArguments: l.verbatim, ...l.opts }, (e, out, err) => res({ code: e ? (typeof e.code === 'number' ? e.code : 1) : 0, out: String(out || ''), err: String(err || '') }))); }
const vcache = new Map();
/** { path, version } of the installed program, or null. The version is asked once per file (path + mtime). */
export async function installed(ad) {
  const f = locate(ad); if (!f) return null;
  if (ad.command) return { path: f, version: ad.minVersion };
  let key = f; try { key += ':' + fs.statSync(f).mtimeMs; } catch {}
  if (!vcache.has(key)) { const r = await run(f, ['--version'], { env: env(ad, homeOf(ad.id)) }); vcache.set(key, (/(\d+\.\d+\.\d+)/.exec(r.out + r.err) || [])[1] || ''); }
  return { path: f, version: vcache.get(key) };
}
export const older = (a, b) => { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0); } return false; };

/** The agent's own home: <data>/cli/<name>, readable by this user only. Its sign-in lives here and nowhere else. */
export function homeOf(id) { const d = path.join(DATA, 'cli', id); fs.mkdirSync(d, { recursive: true, mode: 0o700 }); if (!WIN) try { fs.chmodSync(d, 0o700); } catch {} return d; }
export const sockDir = () => path.join(DATA, 'cli', 'run');
/** An empty folder the agent believes it works in: its own tools are off, every file is read and written by WitMesh's tools. */
export function workDir() { const d = path.join(DATA, 'cli', 'work'); fs.mkdirSync(d, { recursive: true, mode: 0o700 }); return d; }

const PASS = ['LANG', 'LC_ALL', 'LC_CTYPE', 'TZ', 'HTTPS_PROXY', 'HTTP_PROXY', 'ALL_PROXY', 'NO_PROXY', 'https_proxy', 'http_proxy', 'all_proxy', 'no_proxy', 'SSL_CERT_FILE', 'SSL_CERT_DIR', 'NODE_EXTRA_CA_CERTS'];
// what a Windows program cannot start without (none of it is a secret)
const PASS_WIN = ['USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'APPDATA', 'LOCALAPPDATA', 'USERNAME', 'SystemRoot', 'SystemDrive', 'windir', 'ComSpec', 'PATHEXT', 'TEMP', 'TMP', 'ProgramData', 'ProgramFiles', 'ProgramFiles(x86)', 'CommonProgramFiles', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'OS', 'COMPUTERNAME', 'USERDOMAIN'];
/** The environment an agent runs in: built from nothing — no key, token or setting of WitMesh's own environment. */
export function env(ad, home, extra = {}) {
  const u = os.userInfo().username; let e;
  if (WIN) {
    // Windows programs find their own parts and the system's through the profile folders, so those stay as they are;
    // what is the agent's own (its sign-in, its settings, its sessions) is moved by the adapter's own variable or flag
    e = { PATH: [...new Set([path.dirname(process.execPath), path.join(process.env.SystemRoot || 'C:\\Windows', 'System32'), process.env.SystemRoot || 'C:\\Windows', path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0')])].join(';'), TERM: 'dumb', NO_COLOR: '1' };
    for (const k of PASS_WIN) if (process.env[k]) e[k] = process.env[k];
  } else e = { PATH: [...new Set([path.dirname(process.execPath), '/usr/local/bin', '/usr/bin', '/bin'])].join(':'), HOME: home, USER: u, LOGNAME: u, SHELL: '/bin/sh', TERM: 'dumb', NO_COLOR: '1' };
  for (const k of PASS) if (process.env[k]) e[k] = process.env[k];
  return { ...e, ...(ad.env ? ad.env(home) : {}), ...extra };
}

// What a program needs to open the browser from a terminal window the person is looking at (the sign-in only).
const DESK = ['DISPLAY', 'WAYLAND_DISPLAY', 'XAUTHORITY', 'XDG_RUNTIME_DIR', 'XDG_SESSION_TYPE', 'XDG_CURRENT_DESKTOP', 'DBUS_SESSION_BUS_ADDRESS', 'BROWSER'];
/**
 * Open a terminal window that runs one of the agent's own commands (its sign-in): what happens there is between the
 * person and the vendor's program; WitMesh reads nothing of it. → { opened, command } (the command, to type by hand
 * when no terminal could be opened).
 */
export function openTerminal(ad, bin, args, title) {
  const home = homeOf(ad.id), e = env(ad, home); for (const k of DESK) if (process.env[k]) e[k] = process.env[k];
  if (!WIN) e.PATH = [e.PATH, process.env.PATH || ''].join(':');
  const shown = [bin, ...args].map((a) => (/[\s"]/.test(a) ? JSON.stringify(a) : a)).join(' ');
  const mine = Object.entries(ad.env ? ad.env(home) : {});
  const command = WIN ? mine.map(([k, v]) => `set "${k}=${v}" && `).join('') + shown : mine.map(([k, v]) => `${k}=${JSON.stringify(v)} `).join('') + shown;
  const tries = WIN ? [['cmd.exe', ['/c', 'start', title, 'cmd', '/k', bin, ...args]]]
    : process.platform === 'darwin' ? [['osascript', ['-e', `tell application "Terminal" to do script ${JSON.stringify(command)}`, '-e', 'tell application "Terminal" to activate']]]
      : [['x-terminal-emulator', ['-e', bin, ...args]], ['gnome-terminal', ['--', 'env', ...mine.map(([k, v]) => `${k}=${v}`), bin, ...args]], ['konsole', ['-e', bin, ...args]], ['xfce4-terminal', ['-x', bin, ...args]], ['xterm', ['-e', bin, ...args]]];
  for (const [cmd, a] of tries) {
    if (!WIN && !(process.env.PATH || '').split(path.delimiter).some((d) => { try { return fs.statSync(path.join(d, cmd)).isFile(); } catch { return false; } })) continue;
    try { const c = spawn(cmd, a, { detached: true, stdio: 'ignore', windowsHide: false, env: WIN ? { ...process.env, ...Object.fromEntries(mine) } : { ...e }, cwd: home }); c.on('error', () => {}); c.unref(); return { opened: true, command }; } catch {}
  }
  return { opened: false, command };
}

/** End a child and everything it started. */
export function killTree(p, sig = 'SIGTERM') {
  if (!p?.pid) return;
  if (WIN) { try { spawn('taskkill', ['/pid', String(p.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => {}); } catch {} return; }
  try { process.kill(-p.pid, sig); } catch { try { p.kill(sig); } catch {} }
}
