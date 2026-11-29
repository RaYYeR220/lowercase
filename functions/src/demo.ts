import { HttpsError, onCall } from 'firebase-functions/https';
import { FieldValue, getFirestore, Timestamp, type Firestore } from 'firebase-admin/firestore';
import { GENESIS_HASH } from '@lowercase/shared';
import { nextIntegrity, type ChainHead } from './chain.js';
import { BOT, DAY, callableOptions, randomCode, requireUid } from './common.js';
import { DEMO_CHILDREN, DEMO_NAMES, DEMO_SPLIT, buildDemoSeed } from './seed/demo-thread.js';

export const DEMO_TTL_MS = DAY;
/** Live demo families one visitor may hold at once; each costs a few dozen writes. */
export const MAX_LIVE_DEMOS = 3;

async function unusedSeatCode(db: Firestore): Promise<string> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = randomCode();
    const taken = await db.collection('families').where('seatClaim.code', '==', code).limit(1).get();
    if (taken.empty) return code;
  }
  throw new HttpsError('unavailable', 'Could not allocate a seat code, try again.');
}

/**
 * Seeds a demo family: the caller is Maya (seat a), Dan (seat b) is played by the caller's
 * client until someone claims his seat with the seat code. Two weeks of thread history are
 * written with their integrity chain already computed.
 */
export async function createDemoFamilyHandler(db: Firestore, uid: string, now = new Date()): Promise<{ fid: string; seatCode: string }> {
  const mine = await db.collection('families').where('seats.a', '==', uid).get();
  const live = mine.docs.filter((d) => d.get('demo') === true && ((d.get('expiresAt') as Timestamp | undefined)?.toMillis() ?? 0) > now.getTime());
  if (live.length >= MAX_LIVE_DEMOS) {
    throw new HttpsError('resource-exhausted', 'You already have demo families running. They expire after 24 hours.');
  }

  const famRef = db.collection('families').doc();
  const proposalRef = famRef.collection('proposals').doc();
  const expenseRef = famRef.collection('expenses').doc();
  const seed = buildDemoSeed(now, { mayaUid: uid, proposalId: proposalRef.id, expenseId: expenseRef.id });
  const seatCode = await unusedSeatCode(db);
  const expiresAt = Timestamp.fromMillis(now.getTime() + DEMO_TTL_MS);

  const batch = db.batch();
  let head: ChainHead = { seq: 0, hash: GENESIS_HASH };
  for (const m of seed.messages) {
    const integrity = await nextIntegrity(head, m);
    head = { seq: integrity.seq, hash: integrity.hash };
    batch.set(famRef.collection('messages').doc(), {
      authorSeat: m.authorSeat,
      authorUid: m.authorUid,
      kind: m.kind,
      text: m.text,
      ...(m.refId ? { refId: m.refId } : {}),
      createdAt: Timestamp.fromMillis(m.createdAtMillis),
      assist: 'none',
      checkedBy: 'NONE',
      integrity,
    });
  }

  batch.set(famRef, {
    seats: { a: uid, b: BOT },
    memberUids: [uid],
    names: { ...DEMO_NAMES },
    children: DEMO_CHILDREN.map((c) => ({ ...c })),
    split: { ...DEMO_SPLIT },
    custody: seed.custody,
    demo: true,
    expiresAt,
    createdAt: FieldValue.serverTimestamp(),
    chainHead: head,
    seatClaim: { code: seatCode, expiresAt },
  });

  const { createdAtMillis: proposedAt, ...proposal } = seed.proposal;
  batch.set(proposalRef, { ...proposal, createdAt: Timestamp.fromMillis(proposedAt) });
  const { createdAtMillis: filedAt, ...expense } = seed.expense;
  batch.set(expenseRef, { ...expense, createdAt: Timestamp.fromMillis(filedAt) });
  batch.set(db.doc(`users/${uid}`), { fids: FieldValue.arrayUnion(famRef.id) }, { merge: true });

  await batch.commit();
  return { fid: famRef.id, seatCode };
}

// One warm instance so a judge's first "Try it as Maya" doesn't wait for a cold start.
export const createDemoFamily = onCall({ ...callableOptions(), minInstances: 1 }, (req) => createDemoFamilyHandler(getFirestore(), requireUid(req)));
