// What differs between Windows and Linux, on the real system this runs on (no stand-ins): the shell, the recycle bin,
// what rights the user has, the organisation check, the password check refusing a wrong password, finding a browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { scratch } from './helpers.mjs';
scratch('platform');
const plat = await import('../core/platform.mjs');
const { findBrowser } = await import('../core/tools/browser.mjs');
const WIN = process.platform === 'win32', dir = fs.mkdtempSync(path.join(os.tmpdir(), 'witmesh-plat-'));

test('the shell runs a command, returns its output and exit code, also with quotes and Hebrew', async () => {
  const r = await plat.shell(WIN ? 'Write-Output "shalom \'world\' שלום"' : 'echo "shalom \'world\' שלום"');
  assert.equal(r.code, 0); assert.match(r.out, /shalom 'world'/);
  assert.notEqual((await plat.shell(WIN ? 'exit 3' : 'exit 3')).code, 0);
  const cwd = await plat.shell(WIN ? '(Get-Location).Path' : 'pwd', { cwd: dir }); assert.ok(cwd.out.trim().toLowerCase().endsWith(path.basename(dir).toLowerCase()));
});
test('a command that runs too long is stopped', async () => {
  const t0 = Date.now(), r = await plat.shell(WIN ? 'Start-Sleep 30' : 'sleep 30', { timeout: 1500 });
  assert.ok(r.timedOut); assert.ok(Date.now() - t0 < 15000);
});
test('delete goes to the recycle bin / trash', async () => {
  const f = path.join(dir, 'bin me.txt'); fs.writeFileSync(f, 'x'); await plat.trash(f); assert.ok(!fs.existsSync(f));
});
test('the user\'s rights and the organisation check answer', () => {
  const p = plat.privileges(true); assert.equal(typeof p.canAdmin, 'boolean'); assert.equal(typeof p.isRoot, 'boolean'); assert.ok(p.user);
  const e = plat.enterprise(); assert.equal(typeof e.managed, 'boolean'); console.log('    privileges:', JSON.stringify(p), 'organisation:', JSON.stringify(e));
});
test('the computer refuses a wrong password', async () => {
  const r = await plat.osAuth({ method: 'password', password: 'certainly-not-the-password-' + Date.now() });
  assert.equal(r.ok, false); console.log('    answer:', JSON.stringify(r)); assert.notEqual(r.why, 'not-available', 'the password check itself must be usable on this computer');
});
test('a browser the agent can drive is installed', () => { const b = findBrowser(); console.log('    browser:', JSON.stringify(b)); assert.ok(b, 'Chrome, Edge, Chromium, Brave or Firefox'); });
