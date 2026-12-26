// What the agent may do without asking, what it must ask about first, and what it may not do at all.
// Three modes, and only the third is set permission by permission:
//   basic  — a regular user. Asks before deleting files, sending messages, payments, installing software and changing
//            system settings. Nothing runs as administrator.
//   full   — asks only before something that cannot be undone. An administrator command (when this user has that
//            right on the computer) asks each time.
//   custom — the user's own choice: the level on the computer (user | admin | root, "dangerous mode"), which of the
//            five kinds of action ask first, and optionally only some tools, programs and folders.
// The decision is made here from what a tool call IS (its name and arguments), never from what the model says about it:
// a model can add effects to a call (declare a payment), it cannot remove one.
import path from 'node:path';
import os from 'node:os';
import { config, DATA, WIN, uid, emit, bus } from './store.mjs';

export const EFFECTS = ['delete', 'send', 'pay', 'install', 'system', 'screen', 'irreversible'];
export const ASKS = ['delete', 'send', 'pay', 'install', 'system', 'screen']; // screen: taking the mouse and the keyboard (WitMesh Live)
export const MODES = ['basic', 'full', 'custom'];
/** What a permissions object comes to: { mode, osLevel, asks: Set, tools, apps, folders } (an empty list = no limit). */
export function effective(perms = config.permissions) {
  const c = perms.custom || {};
  if (perms.mode === 'full') return { mode: 'full', osLevel: perms.fullLevel === 'admin' ? 'admin' : 'user', asks: new Set(), tools: [], apps: [], folders: [] };
  if (perms.mode === 'custom') return { mode: 'custom', osLevel: ['admin', 'root'].includes(c.osLevel) ? c.osLevel : 'user', asks: new Set(ASKS.filter((k) => c.ask?.[k] !== false)), tools: c.tools || [], apps: c.apps || [], folders: c.folders || [] };
  return { mode: 'basic', osLevel: 'user', asks: new Set(ASKS), tools: [], apps: [], folders: [] };
}

// ---- reading a shell command ------------------------------------------------------------------------------------------
// Heuristics, on purpose broad: a false "ask" costs the user one click, a missed one costs a file.
const RX = {
  delete: /(^|[\s;&|(])(rm|rmdir|unlink|shred|srm|del|erase|rd|remove-item|ri|clear-content|truncate|wipefs|git\s+clean|git\s+reset\s+--hard|find\b.*\s-delete)\b|>\s*\/dev\/sd|\bmv\b.*\s\/dev\/null/i,
  install: /\b(apt|apt-get|dnf|yum|zypper|pacman|apk|snap|flatpak|brew|winget|choco|scoop|msiexec)\b.*\b(install|add|upgrade|update|remove|purge|uninstall|-S|-R|\/i|\/x)\b|\b(pip3?|pipx|npm|pnpm|yarn|cargo|gem|go)\s+(install|add|i|uninstall|remove)\b|\bdpkg\s+-[ir]|\brpm\s+-[iUe]|\b(install-module|install-package|add-appxpackage|start-process\b.*\.(msi|exe))\b|curl[^|]*\|\s*(sudo\s+)?(ba)?sh|\biwr\b.*\|\s*iex/i,
  system: /\b(systemctl|service)\s+(enable|disable|start|stop|restart|mask)|\b(sysctl\s+-w|ufw|iptables|nft|firewall-cmd|netsh|useradd|userdel|usermod|passwd|chpasswd|visudo|crontab|update-grub|grub-install|timedatectl\s+set|hostnamectl\s+set|gsettings\s+set|dconf\s+write|reg(\.exe)?\s+(add|delete|import)|set-itemproperty|new-itemproperty|remove-itemproperty|set-executionpolicy|sc(\.exe)?\s+(config|create|delete|stop)|schtasks\s+\/(create|delete|change)|bcdedit|powercfg|net\s+(user|localgroup)|set-service|stop-service|new-netfirewallrule|set-mppreference|setx|chown|chmod\s+-R|mount|umount|shutdown|reboot|poweroff|restart-computer|stop-computer)\b|>\s*\/etc\/|\btee\s+(-a\s+)?\/etc\//i,
  send: /\b(mail|mailx|sendmail|mutt|msmtp|swaks|send-mailmessage|telegram-send|signal-cli\s+send|wall|write)\b|\bcurl\b.*\s(-X\s*POST|--data|-d\s|-F\s|--form)|\binvoke-(webrequest|restmethod)\b.*-method\s+post|\bgit\s+push\b|\bgh\s+(pr|issue|release)\s+(create|comment)|\b(scp|rsync|sftp|ftp)\b.*@/i,
  pay: /\b(stripe|paypal|payment|checkout|purchase|bitcoin-cli\s+send|sendtoaddress|transfer\s+funds)\b/i,
  irreversible: /\brm\b[^;&|]*\s-[a-z]*[rf]|\b(shred|srm|wipefs|mkfs(\.\w+)?|fdisk|parted|sgdisk|diskpart|format(\.com)?|clear-disk|format-volume|cipher\s+\/w)\b|\bdd\b.*\bof=|\bgit\s+(push\s+.*(--force|-f)\b|reset\s+--hard|clean\s+-[a-z]*f)|\b(del|erase|rd|rmdir|remove-item|ri)\b|\b(drop\s+(table|database)|truncate\s+table)\b|>\s*\/dev\/sd/i,
};
const ELEVATE = /(^|[\s;&|(])(sudo|doas|pkexec|su|runas)\b|-verb\s+runas/i;

export function readCommand(command) {
  const c = String(command || ''), fx = new Set();
  for (const [k, rx] of Object.entries(RX)) if (rx.test(c)) fx.add(k);
  if (fx.has('send') || fx.has('pay')) fx.add('irreversible'); // a sent message or a payment cannot be taken back
  if (ELEVATE.test(c)) fx.add('elevate');
  return fx;
}
/** The first word of every part of a command line: the programs it starts. */
export function programsOf(command) {
  return [...new Set(String(command || '').split(/&&|\|\||[;|&\n]/).map((part) => {
    const w = part.trim().replace(/^(sudo|doas|pkexec|env|nohup|time|start)\s+/i, '').replace(/^\w+=\S+\s+/, '').split(/\s+/)[0] || '';
    return path.basename(w.replace(/^["'&]+|["']+$/g, '')).toLowerCase().replace(/\.(exe|cmd|bat|ps1)$/, '');
  }).filter(Boolean))];
}

// ---- WitMesh's own files are never the agent's to touch -------------------------------------------------------------------
const norm = (p) => { const r = path.resolve(String(p).replace(/^~(?=$|[\\/])/, os.homedir())); return WIN ? r.toLowerCase() : r; };
export const inside = (p, dir) => { const a = norm(p), b = norm(dir); return a === b || a.startsWith(b + path.sep); };
export const touchesOwnData = (p) => inside(p, DATA);
export function commandTouchesOwnData(command) {
  const c = WIN ? String(command).toLowerCase() : String(command), d = norm(DATA);
  const short = d.replace(norm(os.homedir()), '');
  return c.includes(d) || (short !== d && short.length > 4 && c.replace(/\\/g, '/').includes(short.replace(/\\/g, '/'))) || /witmesh[\\/](config\.json|vault\.key|memory\.json|ui\.token)/i.test(c);
}

// ---- the decision ------------------------------------------------------------------------------------------------------
/**
 * call: { tool, effects: Set, paths: [], programs: [], elevated, summary }
 * → { action: 'allow' | 'ask' | 'deny', reason, effects: [] }
 */
export function decide(call, perms = config.permissions) {
  const fx = new Set(call.effects || []), list = [...fx], e = effective(perms);
  if (call.ownData) return { action: 'deny', reason: 'own-data', effects: list };
  for (const p of call.paths || []) if (touchesOwnData(p)) return { action: 'deny', reason: 'own-data', effects: list };
  if (call.elevated || fx.has('elevate')) {
    fx.add('elevate');
    if (e.osLevel === 'user') return { action: 'deny', reason: 'os-level', effects: [...fx] };
  }
  if (e.tools.length && !e.tools.includes(call.tool)) return { action: 'deny', reason: 'tool-not-chosen', effects: [...fx] };
  if (e.apps.length) { const apps = e.apps.map((a) => a.toLowerCase()); for (const prog of call.programs || []) if (!apps.includes(prog)) return { action: 'deny', reason: 'program-not-chosen:' + prog, effects: [...fx] }; }
  if (e.folders.length) for (const p of call.paths || []) if (!e.folders.some((f) => inside(p, f))) return { action: 'deny', reason: 'folder-not-chosen', effects: [...fx] };
  const ask = (reason) => ({ action: 'ask', reason, effects: [...fx] }), allow = { action: 'allow', reason: '', effects: [...fx] };
  if (fx.has('elevate') && e.osLevel !== 'root') return ask('elevate');
  // working on the screen reaches any open program, so a list of chosen programs or folders cannot hold it: it always asks then
  if (fx.has('screen') && (e.apps.length || e.folders.length)) return ask('screen');
  if (e.mode === 'full') return fx.has('irreversible') ? ask('irreversible') : allow;
  const hit = [...fx].find((x) => e.asks.has(x));
  if (hit) return ask(hit);
  if (fx.has('irreversible')) {
    // in "custom", a kind of action the user chose not to be asked about is not asked about for being final either
    const causes = ['delete', 'send', 'pay'].filter((x) => fx.has(x));
    if (e.mode !== 'custom' || !causes.length) return ask('irreversible');
  }
  return allow;
}

// ---- asking the user ---------------------------------------------------------------------------------------------------
// An approval is answered only through the local interface (server.mjs, a signed-in page) — there is no tool for it.
const pending = new Map();
// `secret` is for the code that asked (e.g. a code to check later); the interface never sees it
export const pendingApprovals = () => [...pending.values()].map(({ resolve, timer, secret, ...a }) => a);
export function ask(card, { timeoutMs = 10 * 60000, signal } = {}) {
  return new Promise((resolve) => {
    const id = 'a_' + uid(6), done = (decision, extra) => { if (!pending.has(id)) return; clearTimeout(a.timer); pending.delete(id); emit('approvals'); resolve({ decision, ...extra }); };
    const a = { id, at: Date.now(), ...card, resolve: done, timer: setTimeout(() => done('timeout'), timeoutMs) };
    a.timer.unref?.();
    signal?.addEventListener('abort', () => done('cancelled'), { once: true });
    pending.set(id, a); emit('approvals'); bus.emit('approval', a);
  });
}
export function answer(id, decision, extra = {}) { const a = pending.get(id); if (!a) return false; a.resolve(decision === 'allow' ? 'allow' : 'deny', extra); return true; }
export const getApproval = (id) => pending.get(id);
