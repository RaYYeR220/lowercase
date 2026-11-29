import { HttpsError, onCall } from 'firebase-functions/https';
import { FieldValue, getFirestore, Timestamp, type DocumentData, type DocumentReference, type Firestore } from 'firebase-admin/firestore';
import { GENESIS_HASH } from '@lowercase/shared';
import { nextIntegrity, type ChainHead } from './chain.js';
import { BOT, DAY, callableOptions, isoDate, randomCode, requireUid } from './common.js';
import { windowCount } from './limits.js';
import { DEMO_CHILDREN, DEMO_NAMES, DEMO_SPLIT, buildDemoSeed } from './seed/demo-thread.js';

export const DEMO_TTL_MS = DAY;
/** Live demo families one visitor may hold at once; each costs a few dozen writes. */
export const MAX_LIVE_DEMOS = 3;
/** Demo families one uid may create per UTC day (`users/{uid}.demoCreates`). */
export const MAX_DEMO_CREATES_PER_DAY = 5;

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
 *
 * Both caps are checked and the whole family is written in one transaction that also bumps
 * `users/{uid}.demoCreates`, so parallel calls from one uid serialize on that doc and cannot
 * race past the live-demo count.
 */
export async function createDemoFamilyHandler(db: Firestore, uid: string, now = new Date()): Promise<{ fid: string; seatCode: string }> {
  const famRef = db.collection('families').doc();
  const proposalRef = famRef.collection('proposals').doc();
  const expenseRef = famRef.collection('expenses').doc();
  const seed = buildDemoSeed(now, { mayaUid: uid, proposalId: proposalRef.id, expenseId: expenseRef.id });
  const seatCode = await unusedSeatCode(db);
  const expiresAt = Timestamp.fromMillis(now.getTime() + DEMO_TTL_MS);

  const messages: { ref: DocumentReference; data: DocumentData }[] = [];
  let head: ChainHead = { seq: 0, hash: GENESIS_HASH };
  for (const m of seed.messages) {
    const integrity = await nextIntegrity(head, m);
    head = { seq: integrity.seq, hash: integrity.hash };
    messages.push({
      ref: famRef.collection('messages').doc(),
      data: {
        authorSeat: m.authorSeat,
        authorUid: m.authorUid,
        kind: m.kind,
        text: m.text,
        ...(m.refId ? { refId: m.refId } : {}),
        createdAt: Timestamp.fromMillis(m.createdAtMillis),
        assist: 'none',
        checkedBy: 'NONE',
        integrity,
      },
    });
  }
  const { createdAtMillis: proposedAt, ...proposal } = seed.proposal;
  const { createdAtMillis: filedAt, ...expense } = seed.expense;

  const userRef = db.doc(`users/${uid}`);
  const day = isoDate(now);
  await db.runTransaction(async (tx) => {
    const [user, mine] = await Promise.all([tx.get(userRef), tx.get(db.collection('families').where('seats.a', '==', uid))]);
    const live = mine.docs.filter((d) => d.get('demo') === true && ((d.get('expiresAt') as Timestamp | undefined)?.toMillis() ?? 0) > now.getTime());
    if (live.length >= MAX_LIVE_DEMOS) {
      throw new HttpsError('resource-exhausted', 'You already have demo families running. They expire after 24 hours.');
    }
    const createdToday = windowCount(user.get('demoCreates'), 'day', day);
    if (createdToday >= MAX_DEMO_CREATES_PER_DAY) {
      throw new HttpsError('resource-exhausted', 'You have started enough demo families for today. Try again tomorrow.');
    }

    for (const m of messages) tx.set(m.ref, m.data);
    tx.set(famRef, {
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
    tx.set(proposalRef, { ...proposal, createdAt: Timestamp.fromMillis(proposedAt) });
    tx.set(expenseRef, { ...expense, createdAt: Timestamp.fromMillis(filedAt) });
    tx.set(userRef, { fids: FieldValue.arrayUnion(famRef.id), demoCreates: { day, count: createdToday + 1 } }, { merge: true });
  });
  return { fid: famRef.id, seatCode };
}

// One warm instance so a judge's first "Try it as Maya" doesn't wait for a cold start.
export const createDemoFamily = onCall({ ...callableOptions(), minInstances: 1 }, (req) => createDemoFamilyHandler(getFirestore(), requireUid(req)));
