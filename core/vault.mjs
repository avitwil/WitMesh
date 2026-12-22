// Secrets at rest: the model provider's key and the authenticator secret. AES-256-GCM with a key that is made once on
// this device (vault.key, mode 600) and never leaves it. A sealed value copied to another device cannot be opened there.
// Adapted from WitBox server/vault.mjs.
import fs from 'node:fs';
import crypto from 'node:crypto';
import { fileOf, ensureData } from './store.mjs';

let keyBuf = null;
function key() {
  if (keyBuf) return keyBuf;
  ensureData();
  const f = fileOf('vault.key');
  if (!fs.existsSync(f)) {
    const tmp = f + '.new'; fs.writeFileSync(tmp, crypto.randomBytes(32), { mode: 0o600 });
    try { fs.linkSync(tmp, f); } catch (e) { if (e.code !== 'EEXIST') fs.copyFileSync(tmp, f, fs.constants.COPYFILE_EXCL); }
    fs.unlinkSync(tmp);
  }
  const k = fs.readFileSync(f);
  if (k.length !== 32) throw new Error('vault.key is damaged: saved keys cannot be opened. Connect the provider again.');
  return (keyBuf = k);
}
export const seal = (s) => {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const d = Buffer.concat([c.update(String(s), 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), d].map((b) => b.toString('base64')).join('.');
};
export const open = (s) => {
  const [iv, tag, d] = String(s).split('.').map((x) => Buffer.from(x, 'base64'));
  const c = crypto.createDecipheriv('aes-256-gcm', key(), iv); c.setAuthTag(tag);
  return Buffer.concat([c.update(d), c.final()]).toString('utf8');
};
export const forgetKey = () => { keyBuf = null; };
