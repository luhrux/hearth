import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

// Passwords and sessions of remote access. Only hashes are kept: the password with scrypt, sessions with SHA-256.

const SCRYPT = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
export const MIN_PASSWORD = 10;
/** A device stays signed in this long at most, and is signed out earlier when it is not used. */
export const SESSION_DAYS = 30; export const IDLE_DAYS = 7;
const DAY = 86400000;

const derive = (password: string, salt: Buffer) => new Promise<Buffer>((done, no) => scrypt(password.normalize('NFC'), salt, 32, SCRYPT, (e, k) => (e ? no(e) : done(k))));
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16); return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${(await derive(password, salt)).toString('base64')}`;
}
export async function checkPassword(password: string, stored: string): Promise<boolean> {
  const [kind, n, r, p, salt, hash] = stored.split('$'); if (kind !== 'scrypt' || !salt || !hash) return false;
  if (Number(n) !== SCRYPT.N || Number(r) !== SCRYPT.r || Number(p) !== SCRYPT.p) return false;
  const want = Buffer.from(hash, 'base64'); const got = await derive(String(password), Buffer.from(salt, 'base64')); return want.length === got.length && timingSafeEqual(want, got);
}
/** Says what is wrong with a new password, or null. */
export function weakPassword(p: string): string | null {
  if (typeof p !== 'string' || p.length < MIN_PASSWORD) return `The password needs at least ${MIN_PASSWORD} characters.`;
  if (p.length > 200) return 'The password is too long.';
  if (/^(.)\1+$/.test(p) || /^(0123456789|1234567890|password\d*|qwertyuiop?)$/i.test(p)) return 'This password is too easy to guess.';
  return null;
}

export interface Session { id: string; device: string; address: string; createdAt: number; lastSeen: number }
export interface StoredSession extends Session { hash: string }
export const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');
export function newSession(device: string, address: string, now = Date.now()): { token: string; session: StoredSession } {
  const token = randomBytes(32).toString('base64url'); return { token, session: { id: randomBytes(8).toString('hex'), hash: tokenHash(token), device: device.slice(0, 120) || 'Unknown device', address, createdAt: now, lastSeen: now } };
}
export const expired = (s: Session, now = Date.now()) => now - s.createdAt > SESSION_DAYS * DAY || now - s.lastSeen > IDLE_DAYS * DAY;

/** A readable name for a browser, from its user agent. Only used to tell devices apart in the list. */
export function deviceName(ua: string): string {
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'Unknown system';
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /CriOS|Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  return `${browser} on ${os}`;
}

/**
 * Slows down guessing. Each address may try 5 times in 15 minutes; after that it waits, longer with each miss.
 * All addresses together may try 40 times in 15 minutes, so many addresses cannot guess faster either.
 */
export class Limiter {
  private by = new Map<string, { misses: number[]; until: number; strikes: number }>(); private all: number[] = [];
  constructor(private o = { perAddress: 5, total: 40, window: 15 * 60000 }) {}
  /** Milliseconds to wait before the next try, or 0. */
  wait(address: string, now = Date.now()): number {
    const a = this.by.get(address); this.all = this.all.filter((t) => now - t < this.o.window);
    const own = a ? Math.max(0, a.until - now) : 0; const total = this.all.length >= this.o.total ? this.all[0] + this.o.window - now : 0; return Math.max(own, total);
  }
  miss(address: string, now = Date.now()) {
    const a = this.by.get(address) ?? { misses: [], until: 0, strikes: 0 }; a.misses = a.misses.filter((t) => now - t < this.o.window); a.misses.push(now); this.all.push(now);
    if (a.misses.length >= this.o.perAddress) { a.strikes++; a.until = now + Math.min(this.o.window * 2 ** (a.strikes - 1), 24 * 3600000); a.misses = []; }
    this.by.set(address, a); if (this.by.size > 10000) this.by.delete(this.by.keys().next().value!);
  }
  success(address: string) { this.by.delete(address); }
}
