import { HttpsError, onCall } from 'firebase-functions/https';
import { FieldValue, getFirestore, type DocumentReference, type Firestore, type Timestamp, type Transaction } from 'firebase-admin/firestore';
import { BOT, callableOptions, isRecord, normalizeCode, requireFid, requireUid, type FamilyDoc } from './common.js';
import { withCodeThrottle } from './limits.js';

const WRONG_CODE = 'That seat code is wrong or has expired.';

const isWrongSeatCode = (err: unknown) => err instanceof HttpsError && err.code === 'permission-denied' && err.message === WRONG_CODE;

/**
 * "Take Dan's seat": a second device enters the demo family's seat code and plays the
 * co-parent instead of the bot. Codes only exist on demo families. Wrong codes count against
 * the caller's hourly budget.
 */
export async function claimSeatHandler(db: Firestore, uid: string, data: unknown, now = new Date()): Promise<{ fid: string; seat: 'b' }> {
  const code = normalizeCode(isRecord(data) ? data.code : undefined);
  return withCodeThrottle(db, uid, now, isWrongSeatCode, async () => {
    if (!code) throw new HttpsError('permission-denied', WRONG_CODE);
    return claimByCode(db, uid, code, now);
  });
}

async function claimByCode(db: Firestore, uid: string, code: string, now: Date): Promise<{ fid: string; seat: 'b' }> {
  const matches = await db.collection('families').where('seatClaim.code', '==', code).get();
  const refs = matches.docs.filter((d) => d.get('demo') === true).map((d) => d.ref);
  if (refs.length === 0) throw new HttpsError('permission-denied', WRONG_CODE);

  return db.runTransaction(async (tx) => {
    const snaps = await Promise.all(refs.map((r) => tx.get(r)));
    const snap = snaps.find((s) => {
      const f = s.data() as FamilyDoc | undefined;
      return f?.demo === true && f.seatClaim?.code === code && (f.seatClaim.expiresAt as Timestamp).toMillis() > now.getTime();
    });
    if (!snap) throw new HttpsError('permission-denied', WRONG_CODE);
    const fam = snap.data() as FamilyDoc;
    const fid = snap.id;

    if (fam.seats.b === uid) return { fid, seat: 'b' as const };
    if (fam.seats.a === uid) throw new HttpsError('failed-precondition', "You already hold Maya's seat in this family. Use another device or browser.");
    if (fam.seats.b !== BOT) throw new HttpsError('failed-precondition', "Someone already holds Dan's seat.");

    tx.update(snap.ref, {
      'seats.b': uid,
      memberUids: FieldValue.arrayUnion(uid),
      seatHeldAt: FieldValue.serverTimestamp(),
    });
    tx.set(db.doc(`users/${uid}`), { fids: FieldValue.arrayUnion(fid) }, { merge: true });
    return { fid, seat: 'b' as const };
  });
}

/** Hands the demo seat back to the bot. Only the current holder can do this. */
export async function releaseSeatHandler(db: Firestore, uid: string, data: unknown): Promise<{ ok: true }> {
  const fid = requireFid(data);
  const famRef = db.doc(`families/${fid}`);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(famRef);
    if (!snap.exists) throw new HttpsError('not-found', 'No such family.');
    const fam = snap.data() as FamilyDoc;
    if (fam.seats?.b !== uid) throw new HttpsError('permission-denied', 'Only the person holding the seat can release it.');
    if (fam.demo !== true) throw new HttpsError('failed-precondition', 'Only demo seats can be released.');
    releaseInTx(tx, db, famRef, fid, uid);
    return { ok: true as const };
  });
}

export function releaseInTx(tx: Transaction, db: Firestore, famRef: DocumentReference, fid: string, holder: string): void {
  tx.update(famRef, {
    'seats.b': BOT,
    memberUids: FieldValue.arrayRemove(holder),
    seatHeldAt: FieldValue.delete(),
  });
  tx.set(db.doc(`users/${holder}`), { fids: FieldValue.arrayRemove(fid) }, { merge: true });
}

export const claimSeat = onCall(callableOptions(), (req) => claimSeatHandler(getFirestore(), requireUid(req), req.data));
export const releaseSeat = onCall(callableOptions(), (req) => releaseSeatHandler(getFirestore(), requireUid(req), req.data));
