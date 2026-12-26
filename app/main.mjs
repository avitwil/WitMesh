// WitMesh as a program of its own: a window, an icon in the taskbar and one next to the clock. No browser.
// This is the Electron main process. It shows the same local interface the agent serves on loopback, and it keeps
// the agent running: the agent is the usual `witmesh start`, run as a child with this same runtime, so closing the
// window does not stop scheduled tasks or the other devices' access. Quitting from the tray icon stops both.
//   WitMesh            open the window (starts the agent when it is not running)
//   WitMesh --background   start the agent and the tray icon only (used at sign-in)
// Next to the window there is a small avatar that stays on the screen and can be moved: a click on it offers the
// microphone, or a chat that opens right beside it.
import { app, BrowserWindow, Menu, Tray, dialog, ipcMain, nativeImage, screen, session, shell } from 'electron';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { DATA, ROOT, WIN, fileOf } from '../core/store.mjs';

const background = process.argv.includes('--background');
const he = () => /^(he|iw)/i.test(app.getLocale());
const T = (h, e) => (he() ? h : e);
const iconFile = path.join(ROOT, 'app', WIN ? 'icon.ico' : 'icon.png');
const urlFile = fileOf('ui.url'), logFile = fileOf('witmesh.log');

let win = null, tray = null, agent = null, quitting = false, origin = '', toldAboutTray = false;
let ava = null, menu = null, mini = null, base = '', talking = false, dragT = null;
const preload = path.join(ROOT, 'app', 'preload.cjs');
// what the program itself remembers: whether the avatar is shown, and where the user left it
const prefsFile = path.join(DATA, 'window', 'shell.json');
let prefs = { avatar: true, x: null, y: null };
try { prefs = { ...prefs, ...JSON.parse(fs.readFileSync(prefsFile, 'utf8')) }; } catch {}
const savePrefs = () => { try { fs.mkdirSync(path.dirname(prefsFile), { recursive: true }); fs.writeFileSync(prefsFile, JSON.stringify(prefs)); } catch {} };

// Everything this program keeps (window profile included) lives in WitMesh's own data folder.
fs.mkdirSync(DATA, { recursive: true });
app.setPath('userData', path.join(DATA, 'window'));
// The window only ever talks to this computer: no background calls of the engine's own.
for (const s of ['disable-background-networking', 'disable-component-update', 'no-pings', 'disable-domain-reliability']) app.commandLine.appendSwitch(s);
app.commandLine.appendSwitch('disable-features', 'MediaRouter,OptimizationHints,Translate,AutofillServerCommunication');
// the avatar starts a spoken conversation from its menu, which is not a press inside the page that then listens and speaks
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

const readUrl = () => { try { return fs.readFileSync(urlFile, 'utf8').trim(); } catch { return ''; } };
function alive(addr) {
  return new Promise((done) => {
    let u; try { u = new URL(addr); } catch { return done(false); }
    if (!/^(127\.0\.0\.1|localhost|\[::1\])$/.test(u.hostname)) return done(false); // the interface is loopback only
    const s = net.connect({ host: u.hostname.replace(/[[\]]/g, ''), port: Number(u.port) || 80 });
    const end = (ok) => { s.destroy(); done(ok); };
    s.setTimeout(700, () => end(false)); s.once('connect', () => end(true)); s.once('error', () => end(false));
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Returns the address of the running agent's interface, starting the agent when there is none.
let startingAgent = null;
function ensureAgent() { return startingAgent ||= startAgent().finally(() => { startingAgent = null; }); }
async function startAgent() {
  let addr = readUrl();
  if (addr && await alive(addr)) return addr;
  try { fs.unlinkSync(urlFile); } catch {}
  const log = fs.openSync(logFile, 'w', 0o600);
  let gone = false;
  agent = spawn(process.execPath, [path.join(ROOT, 'bin', 'witmesh.mjs'), 'start'],
    { cwd: ROOT, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: ['ignore', log, log], windowsHide: true });
  fs.closeSync(log);
  const mine = agent;
  mine.once('exit', () => { gone = true; if (agent === mine) agent = null; if (!quitting) agentLost(); });
  mine.once('error', () => { gone = true; });
  for (const until = Date.now() + 45000; Date.now() < until && !gone;) {
    addr = readUrl();
    if (addr && await alive(addr)) return addr;
    await sleep(250);
  }
  throw new Error(T('WitMesh לא עלה. הפרטים נמצאים בקובץ:\n', 'WitMesh did not start. The details are in:\n') + logFile);
}

// The agent stopped while the program is open: bring it back once, and say so if that does not work.
let recovering = false;
// WitMesh's own windows while the agent works on the screen: what was showing is put aside and brought back after.
let aside = null, asideT = null;
function stepAside(yes) {
  if (yes && !aside) {
    aside = { win: !!win && win.isVisible() && !win.isMinimized(), mini: !!mini && mini.isVisible(), ava: !!ava && ava.isVisible() };
    closeMenu(); if (aside.mini) mini.hide(); if (aside.ava) ava.hide(); if (aside.win) win.minimize();
    clearTimeout(asideT); asideT = setTimeout(() => stepAside(false), 11 * 60000); // a "done" that never comes must not keep them away
  } else if (!yes && aside) {
    const was = aside; aside = null; clearTimeout(asideT);
    if (was.ava && ava && !ava.isDestroyed()) ava.showInactive(); if (was.mini && mini && !mini.isDestroyed()) mini.showInactive(); if (was.win && win && !win.isDestroyed()) win.showInactive();
  }
}
async function agentLost() {
  if (recovering) return; recovering = true; stepAside(false);
  try { await sleep(1500); const addr = await ensureAgent(); origin = new URL(addr).origin; base = addr; if (win) win.loadURL(addr); for (const w of [ava, mini]) if (w) w.loadURL(viewUrl(w === ava ? 'avatar' : 'mini')); }
  catch (e) { dialog.showErrorBox('WitMesh', String(e.message || e)); }
  recovering = false;
}

const local = (u) => { try { return new URL(u).origin === origin; } catch { return false; } };
const outside = (u) => { if (/^https?:\/\//i.test(u)) shell.openExternal(u); }; // e.g. the Tailscale sign-in page

function guard() {
  const ses = session.defaultSession;
  // the microphone, for voice, and copying: only for WitMesh's own interface. Nothing else is granted.
  const ok = (perm, from, d) => local(from) && (perm === 'clipboard-sanitized-write' || (perm === 'media' && !(d?.mediaTypes || []).includes('video') && d?.mediaType !== 'video'));
  ses.setPermissionRequestHandler((wc, perm, cb, d) => cb(ok(perm, d?.requestingUrl || wc?.getURL() || '', d)));
  ses.setPermissionCheckHandler((wc, perm, from, d) => ok(perm, from || wc?.getURL() || '', d));
  ses.on('will-download', (e) => e.preventDefault());
}

const web = () => ({ contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false, preload, devTools: !!process.env.WITMESH_DEBUG });
// a window of WitMesh shows WitMesh's own interface and nothing else
function fence(wc) {
  wc.setWindowOpenHandler(({ url }) => { outside(url); return { action: 'deny' }; });
  wc.on('will-navigate', (e, url) => { if (!local(url)) { e.preventDefault(); outside(url); } });
  wc.on('page-title-updated', (e) => e.preventDefault());
}
// the same interface, in one of its small forms; the address carries the device's token the first time
const viewUrl = (view, extra = '') => { const u = new URL(base); u.searchParams.set('view', view); if (extra) u.searchParams.set('voice', '1'); return u.toString(); };

// ---- the avatar: a small window that stays on the screen and can be moved ----------------------------------------------------
const AV = 84;
function clamp(x, y, w, h) { const a = screen.getDisplayNearestPoint({ x: Math.round(x), y: Math.round(y) }).workArea; return { x: Math.round(Math.max(a.x, Math.min(x, a.x + a.width - w))), y: Math.round(Math.max(a.y, Math.min(y, a.y + a.height - h))) }; }
function showAvatar() {
  if (!prefs.avatar || ava || !base) return;
  const wa = screen.getPrimaryDisplay().workArea, at = clamp(prefs.x ?? wa.x + wa.width - AV - 28, prefs.y ?? wa.y + wa.height - AV - 28, AV, AV);
  ava = new BrowserWindow({ ...at, width: AV, height: AV, frame: false, transparent: true, resizable: false, movable: true, minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, alwaysOnTop: true, hasShadow: false, show: false, title: 'WitMesh', backgroundColor: '#00000000', webPreferences: web() });
  ava.setAlwaysOnTop(true, 'floating'); ava.setVisibleOnAllWorkspaces?.(true);
  fence(ava.webContents);
  ava.once('ready-to-show', () => ava && ava.showInactive());
  ava.on('closed', () => { ava = null; clearInterval(dragT); closeMenu(); });
  ava.loadURL(viewUrl('avatar'));
}
function hideAvatar() { closeMenu(); if (mini) mini.close(); if (ava) ava.close(); }
// beside the avatar, on the side that has room: the menu just above or below it, the chat next to it
function beside(w, h, gap = 10) {
  const b = ava.getBounds(), a = screen.getDisplayMatching(b).workArea;
  let x = b.x + b.width + gap; if (x + w > a.x + a.width) x = b.x - gap - w;
  let y = b.y + b.height - h; if (y < a.y) y = a.y; 
  return clamp(x, y, w, h);
}
function closeMenu() { if (menu) { const m = menu; menu = null; try { m.close(); } catch {} } }
function openMenu() {
  if (!ava) return; if (menu) return closeMenu();
  const w = 290, h = 112, b = ava.getBounds(), a = screen.getDisplayMatching(b).workArea;
  let y = b.y - h - 6; if (y < a.y) y = b.y + b.height + 6;
  const at = clamp(b.x + b.width / 2 - w / 2, y, w, h);
  menu = new BrowserWindow({ ...at, width: w, height: h, frame: false, transparent: true, resizable: false, skipTaskbar: true, alwaysOnTop: true, hasShadow: false, show: false, backgroundColor: '#00000000', webPreferences: web() });
  menu.setAlwaysOnTop(true, 'floating'); fence(menu.webContents);
  const mine = menu;
  mine.once('ready-to-show', () => { if (menu === mine) mine.show(); });
  mine.on('blur', () => { if (menu === mine) closeMenu(); });
  mine.on('closed', () => { if (menu === mine) menu = null; });
  mine.loadURL(viewUrl('menu', talking ? '1' : ''));
}
function openMini() {
  if (!ava) return; if (mini) { mini.show(); mini.focus(); return; }
  const w = 380, h = 520, at = beside(w, h);
  mini = new BrowserWindow({ ...at, width: w, height: h, minWidth: 320, minHeight: 360, frame: false, transparent: true, skipTaskbar: true, alwaysOnTop: true, show: false, title: 'WitMesh', backgroundColor: '#00000000', webPreferences: web() });
  mini.setAlwaysOnTop(true, 'floating'); fence(mini.webContents);
  mini.once('ready-to-show', () => mini && mini.show());
  mini.on('closed', () => { mini = null; });
  mini.loadURL(viewUrl('mini'));
}
const fromOurs = (e) => [win, ava, menu, mini].some((w) => w && !w.isDestroyed() && w.webContents === e.sender) && local(e.senderFrame?.url || e.sender.getURL());
function wire() {
  const on = (ch, f) => ipcMain.on(ch, (e, data) => { if (fromOurs(e)) f(data, e); });
  on('avatar-drag', (start) => {
    clearInterval(dragT); if (!ava) return;
    if (!start) { const b = ava.getBounds(); prefs.x = b.x; prefs.y = b.y; savePrefs(); return; }
    closeMenu(); const c = screen.getCursorScreenPoint(), b = ava.getBounds();
    // where in the avatar it was pressed (sent by the window), so it does not jump by the first movement
    const dx = Number.isFinite(start?.x) ? Math.max(0, Math.min(AV, start.x)) : c.x - b.x, dy = Number.isFinite(start?.y) ? Math.max(0, Math.min(AV, start.y)) : c.y - b.y;
    dragT = setInterval(() => { if (!ava) return clearInterval(dragT); const p = screen.getCursorScreenPoint(); ava.setBounds({ ...clamp(p.x - dx, p.y - dy, AV, AV), width: AV, height: AV }); }, 16);
  });
  on('avatar-menu', (d) => { talking = !!d?.voice; openMenu(); });
  on('menu-pick', (what) => { closeMenu(); if (what === 'mic') ava?.webContents.send('cmd', 'mic'); else if (what === 'chat') openMini(); else if (what === 'open') show(); });
  on('mini-close', () => mini?.close());
  on('open-main', () => { mini?.close(); show(); });
  on('voice-state', (s) => { talking = s !== 'off'; });
  // The agent works on the screen (WitMesh Live): WitMesh's own windows step aside, so the program it works in is the
  // one in front and nothing of ours is under the pointer; they come back, without taking the keyboard, when it is done.
  on('live', (yes) => stepAside(!!yes));

  on('set-avatar', (v) => { prefs.avatar = !!v; savePrefs(); if (prefs.avatar) showAvatar(); else hideAvatar(); });
  ipcMain.handle('prefs', (e) => (fromOurs(e) ? { avatar: !!prefs.avatar } : null));
}

async function show() {
  if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); return; }
  win = new BrowserWindow({
    // a light window: the conversation, and a small gear that opens everything else
    width: 480, height: 760, minWidth: 380, minHeight: 520, show: false, title: 'WitMesh', icon: iconFile, backgroundColor: '#0b0b0c',
    autoHideMenuBar: true, webPreferences: web(),
  });
  win.removeMenu();
  const wc = win.webContents;
  fence(wc);
  wc.on('context-menu', (e, p) => {
    const items = [];
    if (p.isEditable) items.push({ role: 'cut', label: T('גזור', 'Cut'), enabled: p.editFlags.canCut }, { role: 'paste', label: T('הדבק', 'Paste'), enabled: p.editFlags.canPaste });
    if (p.isEditable || p.selectionText) items.splice(p.isEditable ? 1 : 0, 0, { role: 'copy', label: T('העתק', 'Copy'), enabled: p.editFlags.canCopy });
    if (p.isEditable) items.push({ type: 'separator' }, { role: 'selectAll', label: T('בחר הכול', 'Select all') });
    if (items.length) Menu.buildFromTemplate(items).popup({ window: win });
  });
  // closing the window leaves the agent working; the tray icon brings the window back
  win.on('close', (e) => {
    if (quitting || !tray) return;
    e.preventDefault(); win.hide();
    if (WIN && !toldAboutTray) { toldAboutTray = true; try { tray.displayBalloon({ title: 'WitMesh', content: T('WitMesh ממשיך לפעול ברקע. יציאה מלאה: לחיצה ימנית על הסמל שליד השעון.', 'WitMesh keeps working in the background. To quit, right-click its icon next to the clock.') }); } catch {} }
  });
  win.on('closed', () => { win = null; if (!tray && !ava && !quitting) quit(); });
  win.once('ready-to-show', () => win && win.show());
  try {
    const addr = await ensureAgent(); origin = new URL(addr).origin; base = addr;
    await win.loadURL(addr);
    showAvatar();
  } catch (e) {
    dialog.showErrorBox('WitMesh', String(e.message || e));
    quit();
  }
}

function makeTray() {
  try {
    const img = nativeImage.createFromPath(iconFile);
    tray = new Tray(WIN ? img : img.resize({ width: 22, height: 22 }));
    tray.setToolTip('WitMesh');
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: T('פתיחת WitMesh', 'Open WitMesh'), click: show },
      { label: T('אווטאר על המסך', 'Avatar on the screen'), type: 'checkbox', checked: !!prefs.avatar, click: (i) => { prefs.avatar = i.checked; savePrefs(); if (prefs.avatar) showAvatar(); else hideAvatar(); } },
      { type: 'separator' },
      { label: T('יציאה (הסוכן יפסיק לפעול)', 'Quit (the agent stops)'), click: quit },
    ]));
    tray.on('click', show);
  } catch { tray = null; } // a desktop without a tray: closing the window then quits
}

function quit() {
  quitting = true;
  const a = agent; agent = null;
  if (a) { try { a.kill(); } catch {} } // an agent this program did not start (a service) is left running
  if (a && !WIN) { try { fs.unlinkSync(urlFile); } catch {} }
  app.quit();
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => show());
  app.on('window-all-closed', () => { /* stays in the tray */ });
  app.on('before-quit', () => { quitting = true; if (agent) { try { agent.kill(); } catch {} agent = null; } });
  app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    guard(); wire(); makeTray();
    if (background && tray) { try { base = await ensureAgent(); origin = new URL(base).origin; showAvatar(); } catch {} }
    else await show();
  });
}
