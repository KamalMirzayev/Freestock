import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import * as argon2 from 'argon2';
import { config } from './config';

export const newToken = () => randomBytes(32).toString('base64url');
export const hmac = (value: string) => createHmac('sha256', config.APP_SECRET).update(value).digest('hex');
export const safeEqual = (a: string, b: string) => {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};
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
