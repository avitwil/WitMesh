// Codes from an authenticator app (RFC 6238, SHA-1, 6 digits, 30 seconds), used once a second device has joined.
import crypto from 'node:crypto';

const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const b32 = (buf) => { let bits = '', out = ''; for (const b of buf) bits += b.toString(2).padStart(8, '0'); for (let i = 0; i < bits.length; i += 5) out += A[parseInt(bits.slice(i, i + 5).padEnd(5, '0'), 2)]; return out; };
export const unb32 = (s) => { let bits = ''; for (const c of String(s).toUpperCase().replace(/[^A-Z2-7]/g, '')) bits += A.indexOf(c).toString(2).padStart(5, '0'); const out = []; for (let i = 0; i + 8 <= bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8), 2)); return Buffer.from(out); };
export const newSecret = () => b32(crypto.randomBytes(20));
export function codeAt(secret, t = Date.now()) {
  const c = Buffer.alloc(8); c.writeBigUInt64BE(BigInt(Math.floor(t / 30000)));
  const h = crypto.createHmac('sha1', unb32(secret)).update(c).digest(), o = h[h.length - 1] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0');
}
/** True for the current code and the one before or after it (clocks differ a little). */
export function verify(secret, code, t = Date.now()) {
  const c = String(code || '').replace(/\D/g, ''); if (c.length !== 6 || !secret) return false;
  return [-1, 0, 1].some((d) => { const want = codeAt(secret, t + d * 30000); return want.length === c.length && crypto.timingSafeEqual(Buffer.from(want), Buffer.from(c)); });
}
export const uri = (secret, label) => `otpauth://totp/WitMesh:${encodeURIComponent(label)}?secret=${secret}&issuer=WitMesh`;
