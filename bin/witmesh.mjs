#!/usr/bin/env node
// witmesh start | open | status | setup | service install|remove | version
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { load, config, save, DATA, ROOT, WIN, VERSION, fileOf } from '../core/store.mjs';

const [cmd = 'help', ...args] = process.argv.slice(2);
const flag = (n, d) => { const i = args.indexOf('--' + n); return i < 0 ? d : args[i + 1] ?? true; };
const urlFile = () => fileOf('ui.url');

async function start() {
  // one bad callback must not take the agent down: it is logged and the agent keeps serving
  process.on('uncaughtException', (e) => console.error('internal error:', e?.stack || e));
  process.on('unhandledRejection', (e) => console.error('internal error:', e?.stack || e));
  const { boot } = await import('../core/server.mjs');
  const s = await boot({ uiPort: Number(flag('port', 0)) || undefined });
  fs.writeFileSync(urlFile(), s.url, { mode: 0o600 });
  console.log(`WitMesh ${VERSION} is running on this computer.\nOpen it with:  witmesh open`);
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { try { fs.unlinkSync(urlFile()); } catch {} process.exit(0); });
}
function open() {
  let url = ''; try { url = fs.readFileSync(urlFile(), 'utf8').trim(); } catch {}
  if (!url) { console.error('WitMesh is not running. Start it with: witmesh start'); process.exit(1); }
  if (flag('print')) return console.log(url);
  const c = WIN ? spawn('cmd.exe', ['/c', 'start', '""', url], { detached: true, stdio: 'ignore', windowsHide: true }) : spawn('xdg-open', [url], { detached: true, stdio: 'ignore' });
  c.on('error', () => console.log(url)); c.unref();
}
// First-run setup without the interface (a server has no screen). The same rules as the app: the level must be one this
// user really has, and an organisation's computer is set up only by an administrator who confirmed the warning.
async function setup() {
  load(); if (config.setupDone && !flag('force')) { console.error('Already set up. Permissions are changed in the app (it checks that it is you).'); process.exit(1); }
  if (config.setupDone) { console.error('--force does not change a device that is set up.'); process.exit(1); }
  const plat = await import('../core/platform.mjs'), { ROLES } = await import('../core/memory.mjs');
  const priv = plat.privileges(), ent = plat.enterprise(), role = flag('role', 'personal'), level = flag('level', 'user'), mode = { partial: 'basic', scoped: 'custom' }[flag('mode', 'basic')] || flag('mode', 'basic'), kind = flag('kind', 'desktop');
  if (ent.managed) {
    console.error(`WARNING: this computer looks like it belongs to an organisation (${ent.signs.join(', ')}). An agent that works on it can reach the organisation's data. Install only if you are allowed to.`);
    if (!priv.canAdmin) { console.error('Only an administrator can install WitMesh on an organisation computer.'); process.exit(2); }
    if (!flag('i-am-allowed')) { console.error('To continue, run again with --i-am-allowed'); process.exit(2); }
  }
  if (!ROLES[role]) { console.error('role must be one of: ' + Object.keys(ROLES).join(', ')); process.exit(1); }
  if (!['basic', 'full', 'custom'].includes(mode)) { console.error('mode must be one of: basic, full, custom'); process.exit(1); }
  if (!plat.levelAllowed(level, priv)) { console.error(`This user does not have the "${level}" level on this computer.`); process.exit(2); }
  if (level === 'root') console.error('Dangerous mode: the agent may run commands as administrator.');
  Object.assign(config.device, { role, kind: kind === 'server' ? 'server' : 'desktop', name: String(flag('name', config.device.name)) });
  const { cleanPermissions } = await import('../core/control.mjs');
  // a level other than "user" is a permission chosen on its own: that is the "custom" mode
  config.permissions = { ...cleanPermissions({ mode: level !== 'user' && mode === 'basic' ? 'custom' : mode, custom: { ...config.permissions.custom, osLevel: level } }, priv), changedAt: Date.now() };
  if (config.device.kind === 'server') config.inbound.tasks = 'allow';
  if (flag('mesh')) config.mesh.enabled = true;
  config.lang = flag('lang', 'he') === 'en' ? 'en' : 'he'; config.setupDone = true; save();
  console.log(`Set up: ${config.device.name}, role ${role}, ${config.device.kind}, permissions ${config.permissions.mode}.`);
}
function service() {
  const node = process.execPath, script = path.join(ROOT, 'bin', 'witmesh.mjs');
  if (WIN) { // starts when the user signs in, as the user (never as SYSTEM)
    const r = args[0] === 'remove' ? spawnSync('schtasks', ['/Delete', '/TN', 'WitMesh', '/F'], { stdio: 'inherit' })
      : spawnSync('schtasks', ['/Create', '/TN', 'WitMesh', '/SC', 'ONLOGON', '/RL', 'LIMITED', '/F', '/TR', process.versions.electron ? `"${node}" --background` : `"${node}" "${script}" start`], { stdio: 'inherit' });
    process.exit(r.status || 0);
  }
  const dir = path.join(os.homedir(), '.config', 'systemd', 'user'), unit = path.join(dir, 'witmesh.service');
  if (args[0] === 'remove') { spawnSync('systemctl', ['--user', 'disable', '--now', 'witmesh'], { stdio: 'inherit' }); try { fs.unlinkSync(unit); } catch {} return; }
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(unit, `[Unit]\nDescription=WitMesh agent\nAfter=network-online.target\n\n[Service]\nExecStart=${node} ${script} start\nRestart=on-failure\nRestartSec=5\n\n[Install]\nWantedBy=default.target\n`);
  spawnSync('systemctl', ['--user', 'daemon-reload'], { stdio: 'inherit' }); spawnSync('systemctl', ['--user', 'enable', '--now', 'witmesh'], { stdio: 'inherit' });
}
function status() { load(); let up = false; try { up = !!fs.readFileSync(urlFile(), 'utf8'); } catch {}
  console.log(JSON.stringify({ version: VERSION, running: up, data: DATA, device: config.device, permissions: { mode: config.permissions.mode }, accounts: config.accounts.map((a) => a.provider), models: config.models, mesh: config.mesh.enabled, peers: Object.values(config.peers).map((p) => ({ name: p.name, trusted: !!p.trusted })) }, null, 1)); }

const cmds = { start, open, setup, service, status, version: () => console.log(VERSION),
  help: () => console.log('witmesh start | open [--print] | status | setup --role <role> [--kind desktop|server] [--mode basic|full|custom] [--level user|admin|root] [--mesh] | service install|remove') };
await (cmds[cmd] || cmds.help)();
