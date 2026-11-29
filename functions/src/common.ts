import { HttpsError, type CallableOptions, type CallableRequest } from 'firebase-functions/https';
import type { Timestamp } from 'firebase-admin/firestore';
import type { Custody, Seat } from '@lowercase/shared';

export const REGION = 'us-central1';
export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

/** Marker stored in `seats.b` and `authorUid` while the demo co-parent is played by the client. */
export const BOT = 'bot';

/** App Check is enforced in production; the emulator has no App Check tokens. */
export function callableOptions(): CallableOptions {
  return { region: REGION, enforceAppCheck: process.env.FUNCTIONS_EMULATOR !== 'true' };
}

export function requireUid(req: CallableRequest<unknown>): string {
  const uid = req.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in first.');
  return uid;
}

/** The caller's uid, for actions a guest (anonymous) session may not take. */
export function requireAccount(req: CallableRequest<unknown>): string {
  const uid = requireUid(req);
  if (req.auth?.token.firebase?.sign_in_provider === 'anonymous') {
    throw new HttpsError('permission-denied', 'Creating a family needs an account: sign in with Google first. Guest sessions can only try the demo.');
  }
  return uid;
}

/** Invite and seat codes: no 0/O/1/I, so they survive being read aloud or typed from a QR caption. */
export const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function randomCode(length = 6): string {
  // 32 symbols divide 256 evenly, so `byte % 32` is unbiased.
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(length));
  return Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
}

export function normalizeCode(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const code = v.trim().toUpperCase();
  return code.length === 6 && [...code].every((c) => CODE_ALPHABET.includes(c)) ? code : null;
}

export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function invalid(message: string): never {
  throw new HttpsError('invalid-argument', message);
}

export function requireFid(data: unknown): string {
  const fid = isRecord(data) ? data.fid : undefined;
  if (typeof fid !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(fid)) invalid('fid is required.');
  return fid;
}

export function cleanName(v: unknown, field: string, max = 40): string {
  if (typeof v !== 'string' || v.trim().length === 0 || v.trim().length > max) invalid(`${field} must be 1-${max} characters.`);
  return v.trim().replace(/\s+/g, ' ');
}

/** `YYYY-MM-DD` of a UTC instant. */
export function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** Parses a real calendar date `YYYY-MM-DD` as UTC midnight, or null. */
export function parseIsoDate(s: unknown): Date | null {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(`${s}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || isoDate(d) !== s ? null : d;
}

export function isSeat(v: unknown): v is Seat {
  return v === 'a' || v === 'b';
}

const PATTERNS: readonly Custody['pattern'][] = ['2-2-3', 'alt-week', 'eow'];

export function parseCustody(v: unknown): Custody {
  if (!isRecord(v)) invalid('custody is required.');
  const { pattern, anchor, first, handoffTime } = v;
  if (typeof pattern !== 'string' || !PATTERNS.includes(pattern as Custody['pattern'])) invalid('custody.pattern must be 2-2-3, alt-week or eow.');
  const anchorDate = parseIsoDate(anchor);
  if (!anchorDate) invalid('custody.anchor must be a YYYY-MM-DD date.');
  if (anchorDate.getUTCDay() !== 1) invalid('custody.anchor must be a Monday.');
  if (!isSeat(first)) invalid("custody.first must be 'a' or 'b'.");
  if (typeof handoffTime !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(handoffTime)) invalid('custody.handoffTime must be HH:MM.');
  return { pattern: pattern as Custody['pattern'], anchor: anchor as string, first, handoffTime };
}

export interface FamilyDoc {
  seats: { a?: string; b?: string };
  memberUids?: string[];
  names?: { a?: string; b?: string };
  demo?: boolean;
  inviteCode?: string;
  chainHead?: { seq: number; hash: string };
  seatClaim?: { code: string; expiresAt: Timestamp };
  expiresAt?: Timestamp;
  seatHeldAt?: Timestamp;
}

/** Real (human) uids in the family, the bot excluded. */
export function humanUids(f: FamilyDoc): string[] {
  const seats = [f.seats?.a, f.seats?.b].filter((u): u is string => typeof u === 'string' && u !== BOT && u !== '');
  return [...new Set([...(f.memberUids ?? []), ...seats])];
}
