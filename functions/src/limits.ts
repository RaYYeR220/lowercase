import { HttpsError } from 'firebase-functions/https';
import { logger } from 'firebase-functions';
import type { DocumentReference, Firestore } from 'firebase-admin/firestore';
import { isRecord } from './common.js';

/** Wrong invite or seat codes one uid may enter per UTC hour. */
export const MAX_CODE_FAILS_PER_HOUR = 10;

/** `YYYY-MM-DDTHH` of a UTC instant. */
export function hourKey(d: Date): string {
  return d.toISOString().slice(0, 13);
}

/** A stored counter value; anything that is not a positive whole number counts as zero. */
export function storedCount(v: unknown): number {
  return typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : 0;
}

/**
 * The count a `{ day | hour, count }` counter on a user doc holds for the window `key`.
 * A counter from an earlier window, a missing one or a malformed one counts as zero.
 */
export function windowCount(counter: unknown, unit: 'day' | 'hour', key: string): number {
  return isRecord(counter) && counter[unit] === key ? storedCount(counter.count) : 0;
}

async function handBack(db: Firestore, userRef: DocumentReference, hour: string): Promise<void> {
  try {
    await db.runTransaction(async (tx) => {
      const count = windowCount((await tx.get(userRef)).get('codeFails'), 'hour', hour);
      if (count > 0) tx.update(userRef, { 'codeFails.count': count - 1 });
    });
  } catch (err) {
    logger.warn('code throttle: could not hand back an attempt', { uid: userRef.id, err: String(err) });
  }
}

/**
 * Runs one invite or seat code check for `uid` under the wrong-code budget
 * (`users/{uid}.codeFails`). The attempt is booked as a failure before the code is checked, so
 * parallel guesses cannot all pass a stale count; when the outcome is not a wrong code (a
 * success, or any other error) the booking is handed back.
 */
export async function withCodeThrottle<T>(
  db: Firestore,
  uid: string,
  now: Date,
  isWrongCode: (err: unknown) => boolean,
  attempt: () => Promise<T>,
): Promise<T> {
  const hour = hourKey(now);
  const userRef = db.doc(`users/${uid}`);
  await db.runTransaction(async (tx) => {
    const count = windowCount((await tx.get(userRef)).get('codeFails'), 'hour', hour);
    if (count >= MAX_CODE_FAILS_PER_HOUR) {
      throw new HttpsError('resource-exhausted', 'Too many wrong codes. Wait an hour and try again.');
    }
    tx.set(userRef, { codeFails: { hour, count: count + 1 } }, { merge: true });
  });

  let result: T;
  try {
    result = await attempt();
  } catch (err) {
    if (!isWrongCode(err)) await handBack(db, userRef, hour);
    throw err;
  }
  await handBack(db, userRef, hour);
  return result;
}
