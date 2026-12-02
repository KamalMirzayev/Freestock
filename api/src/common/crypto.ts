import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import * as argon2 from 'argon2';
import { config } from './config';

export const newToken = () => randomBytes(32).toString('base64url');
export const hmac = (value: string) => createHmac('sha256', config.APP_SECRET).update(value).digest('hex');
export const safeEqual = (a: string, b: string) => {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};
/** AES-256-GCM for secrets kept in the database; the key is derived from APP_SECRET and never stored. */
const sealKey = (secret = config.APP_SECRET) => Buffer.from(hkdfSync('sha256', secret, 'freestock', 'settings-v1', 32));
export function seal(plain: string, secret?: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', sealKey(secret), iv);
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return ['v1', iv.toString('base64url'), c.getAuthTag().toString('base64url'), ct.toString('base64url')].join('.');
}
/** Returns null when the value was sealed with another key or was tampered with. */
export function unseal(sealed: string, secret?: string): string | null {
  const [v, iv, tag, ct] = sealed.split('.');
  if (v !== 'v1' || !iv || !tag || ct === undefined) return null;
  try {
    const d = createDecipheriv('aes-256-gcm', sealKey(secret), Buffer.from(iv, 'base64url'));
    d.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([d.update(Buffer.from(ct, 'base64url')), d.final()]).toString('utf8');
  } catch { return null; }
}

export const newOtp = () => String(randomInt(0, 1_000_000)).padStart(6, '0');

const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
/** One-time password like "K7mQ-2p9x-T4ab" (no ambiguous characters). */
export function newTempPassword(): string {
  let s = '';
  for (let i = 0; i < 12; i++) s += ALPHA[randomInt(0, ALPHA.length)];
  return `${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8)}`;
}

export const hashPassword = (pw: string) => argon2.hash(pw, { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 });
export const verifyPassword = (hash: string, pw: string) => argon2.verify(hash, pw).catch(() => false);

export function passwordProblems(pw: string, voen?: string): string[] {
  const p: string[] = [];
  if (pw.length < 10) p.push('Ən azı 10 simvol');
  if (!/[a-z]/.test(pw) || !/[A-Z]/.test(pw)) p.push('Böyük və kiçik hərf');
  if (!/\d/.test(pw)) p.push('Rəqəm');
  if (!/[^A-Za-z0-9]/.test(pw)) p.push('Xüsusi simvol');
  if (voen && pw.includes(voen)) p.push('VÖEN-i ehtiva etməməlidir');
  if (pw.length > 128) p.push('Ən çox 128 simvol');
  return p;
}

export function maskPhone(phone: string): string {
  const d = phone.replace(/\D/g, '');
  return d.length < 7 ? '•••' : `+${d.slice(0, 5)} ••• •• ${d.slice(-2)}`;
}
