import { HttpsError, onCall } from 'firebase-functions/https';
import { logger } from 'firebase-functions';
import { FieldValue, getFirestore, Timestamp, type Firestore } from 'firebase-admin/firestore';
import { GENESIS_HASH, type Custody } from '@lowercase/shared';
import {
  DAY,
  callableOptions,
  cleanName,
  humanUids,
  invalid,
  isRecord,
  normalizeCode,
  parseCustody,
  randomCode,
  requireFid,
  requireUid,
  type FamilyDoc,
} from './common.js';
import { fcmSender, pushToUser, type PushSender } from './notify.js';

export const INVITE_TTL_MS = 7 * DAY;
export const MAX_CHILDREN = 6;

export interface NewFamily {
  names: { a: string };
  children: { name: string; birthYear: number }[];
  split: { a: number; b: number };
  custody: Custody;
}

export function parseNewFamily(data: unknown, now: Date): NewFamily {
  if (!isRecord(data)) invalid('Family details are required.');
  if (!isRecord(data.names)) invalid('names.a is required.');
  const a = cleanName(data.names.a, 'names.a');

  const thisYear = now.getUTCFullYear();
  if (!Array.isArray(data.children) || data.children.length < 1 || data.children.length > MAX_CHILDREN) {
    invalid(`children must list 1 to ${MAX_CHILDREN} children.`);
  }
  const children = data.children.map((c: unknown) => {
    if (!isRecord(c)) invalid('Each child needs a name and a birth year.');
    const name = cleanName(c.name, 'child name');
    const birthYear = c.birthYear;
    if (typeof birthYear !== 'number' || !Number.isInteger(birthYear) || birthYear < thisYear - 25 || birthYear > thisYear) {
      invalid('child birthYear must be a year within the last 25 years.');
    }
    return { name, birthYear };
  });

  const split = data.split;
  if (!isRecord(split)) invalid('split is required.');
  const pct = (v: unknown) => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 100;
  if (!pct(split.a) || !pct(split.b) || (split.a as number) + (split.b as number) !== 100) {
    invalid('split.a and split.b must be whole percents that sum to 100.');
  }

  return { names: { a }, children, split: { a: split.a as number, b: split.b as number }, custody: parseCustody(data.custody) };
}

const ALREADY_EXISTS = 6;

export async function createFamilyHandler(db: Firestore, uid: string, data: unknown, now = new Date()): Promise<{ fid: string; inviteCode: string }> {
  const input = parseNewFamily(data, now);
  const famRef = db.collection('families').doc();
  for (let attempt = 0; attempt < 5; attempt++) {
    const inviteCode = randomCode();
    const batch = db.batch();
    batch.create(db.doc(`invites/${inviteCode}`), {
      fid: famRef.id,
      createdBy: uid,
      expiresAt: Timestamp.fromMillis(now.getTime() + INVITE_TTL_MS),
    });
    batch.set(famRef, {
      seats: { a: uid },
      memberUids: [uid],
      names: input.names,
      children: input.children,
      split: input.split,
      custody: input.custody,
      demo: false,
      createdAt: FieldValue.serverTimestamp(),
      chainHead: { seq: 0, hash: GENESIS_HASH },
      inviteCode,
    });
    batch.set(db.doc(`users/${uid}`), { fids: FieldValue.arrayUnion(famRef.id) }, { merge: true });
    try {
      await batch.commit();
      return { fid: famRef.id, inviteCode };
    } catch (err) {
      if ((err as { code?: unknown }).code !== ALREADY_EXISTS) throw err;
    }
  }
  throw new HttpsError('unavailable', 'Could not allocate an invite code, try again.');
}

export async function joinFamilyHandler(db: Firestore, uid: string, data: unknown, now = new Date()): Promise<{ fid: string }> {
  if (!isRecord(data)) invalid('code and name are required.');
  const name = cleanName(data.name, 'name');
  const code = normalizeCode(data.code);
  if (!code) throw new HttpsError('not-found', 'That invite code is not valid.');

  return db.runTransaction(async (tx) => {
    const inviteRef = db.doc(`invites/${code}`);
    const invite = await tx.get(inviteRef);
    const expiresAt = invite.get('expiresAt') as Timestamp | undefined;
    if (!invite.exists || !expiresAt || expiresAt.toMillis() <= now.getTime()) {
      throw new HttpsError('not-found', 'That invite code is not valid or has expired.');
    }
    const fid = invite.get('fid') as string;
    const famRef = db.doc(`families/${fid}`);
    const famSnap = await tx.get(famRef);
    if (!famSnap.exists) throw new HttpsError('not-found', 'That invite code is not valid or has expired.');
    const fam = famSnap.data() as FamilyDoc;
    if (fam.seats?.a === uid || fam.seats?.b === uid || fam.memberUids?.includes(uid)) {
      throw new HttpsError('already-exists', 'You are already in this family.');
    }
    if (fam.seats?.b) throw new HttpsError('failed-precondition', 'This family already has two parents.');

    tx.update(famRef, {
      'seats.b': uid,
      'names.b': name,
      memberUids: FieldValue.arrayUnion(uid),
      inviteCode: FieldValue.delete(),
    });
    tx.delete(inviteRef);
    tx.set(db.doc(`users/${uid}`), { fids: FieldValue.arrayUnion(fid) }, { merge: true });
    return { fid };
  });
}

/** Erases a family: the thread, proposals, expenses, its invites and the links from both profiles. */
export async function eraseFamily(db: Firestore, fid: string, fam: FamilyDoc): Promise<void> {
  await db.recursiveDelete(db.doc(`families/${fid}`));
  const invites = await db.collection('invites').where('fid', '==', fid).get();
  const batch = db.batch();
  for (const inv of invites.docs) batch.delete(inv.ref);
  for (const u of humanUids(fam)) batch.set(db.doc(`users/${u}`), { fids: FieldValue.arrayRemove(fid) }, { merge: true });
  await batch.commit();
}

/**
 * "Delete my data": any member may erase the whole family record. Neither parent can edit or
 * delete single messages; this removes everything at once, then tells the other parent.
 */
export async function deleteFamilyHandler(db: Firestore, sender: PushSender, uid: string, data: unknown): Promise<{ ok: true }> {
  const fid = requireFid(data);
  const snap = await db.doc(`families/${fid}`).get();
  if (!snap.exists) throw new HttpsError('not-found', 'No such family.');
  const fam = snap.data() as FamilyDoc;
  if (!fam.memberUids?.includes(uid)) throw new HttpsError('permission-denied', 'Only a member of this family can delete it.');

  await eraseFamily(db, fid, fam);

  const push = {
    title: 'Family record deleted',
    body: 'Your co-parent deleted the shared family record.',
    data: { type: 'family-deleted', fid },
  };
  for (const other of humanUids(fam).filter((u) => u !== uid)) {
    try {
      await pushToUser(db, sender, other, push);
    } catch (err) {
      logger.warn('deleteFamily: push failed', { fid, err: String(err) });
    }
  }
  return { ok: true };
}

export const createFamily = onCall(callableOptions(), (req) => createFamilyHandler(getFirestore(), requireUid(req), req.data));
export const joinFamily = onCall(callableOptions(), (req) => joinFamilyHandler(getFirestore(), requireUid(req), req.data));
export const deleteFamily = onCall(callableOptions(), (req) => deleteFamilyHandler(getFirestore(), fcmSender, requireUid(req), req.data));
