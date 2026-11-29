import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, test } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  Timestamp,
  addDoc,
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  setLogLevel,
  updateDoc,
  where,
  type Firestore,
} from 'firebase/firestore';

const PROJECT_ID = 'demo-lowercase';
const RULES_PATH = fileURLToPath(new URL('../firestore.rules', import.meta.url));

const MAYA = 'uid-maya';
const DAN = 'uid-dan';
const CLAIMER = 'uid-claimer';
const STRANGER = 'uid-stranger';
const OTHER_A = 'uid-other-a';
const OTHER_B = 'uid-other-b';

const REAL = 'fam-real';
const DEMO = 'fam-demo';
const NODEMO_BOT = 'fam-nodemo-bot';
const CLAIMED = 'fam-claimed';
const OTHER = 'fam-other';

let env: RulesTestEnvironment;

function db(uid: string | null): Firestore {
  const ctx = uid === null ? env.unauthenticatedContext() : env.authenticatedContext(uid);
  return ctx.firestore() as unknown as Firestore;
}

function familyDoc(seatA: string, seatB: string, memberUids: string[], demo: boolean) {
  return {
    seats: { a: seatA, b: seatB },
    memberUids,
    names: { a: 'Maya', b: 'Dan' },
    children: [
      { name: 'Ava', birthYear: 2017 },
      { name: 'Leo', birthYear: 2020 },
    ],
    split: { a: 60, b: 40 },
    custody: { pattern: '2-2-3', anchor: '2026-11-30', first: 'a', handoffTime: '18:00' },
    demo,
    createdAt: Timestamp.fromMillis(Date.UTC(2026, 10, 29)),
    chainHead: { seq: 1, hash: 'f'.repeat(64) },
  };
}

function seededMessage(authorSeat: 'a' | 'b', authorUid: string) {
  return {
    authorSeat,
    authorUid,
    kind: 'text',
    text: 'Pick up Leo Fri 6pm.',
    createdAt: Timestamp.fromMillis(Date.UTC(2026, 10, 28)),
    assist: 'none',
    checkedBy: 'RULES',
    integrity: { seq: 1, hash: 'f'.repeat(64), prevHash: '0'.repeat(64) },
  };
}

function seededProposal(proposedBy: 'a' | 'b', status = 'proposed') {
  return {
    type: 'swap',
    proposedBy,
    payload: { give: '2026-12-04', take: '2026-12-11', note: 'work trip' },
    status,
    createdAt: Timestamp.fromMillis(Date.UTC(2026, 10, 28)),
  };
}

function seededExpense(paidBy: 'a' | 'b', status = 'requested') {
  return {
    paidBy,
    amountCents: 8600,
    currency: 'USD',
    merchant: 'Soccer Shop',
    date: '2026-11-27',
    category: 'activities',
    status,
    extractedBy: 'MANUAL',
    createdAt: Timestamp.fromMillis(Date.UTC(2026, 10, 28)),
  };
}

function newMessage(over: Record<string, unknown> = {}) {
  return {
    authorSeat: 'a',
    authorUid: MAYA,
    kind: 'text',
    text: 'Pickup is Fri 6pm at school.',
    createdAt: serverTimestamp(),
    assist: 'none',
    checkedBy: 'ON_DEVICE',
    ...over,
  };
}

function newProposal(over: Record<string, unknown> = {}) {
  return {
    type: 'swap',
    proposedBy: 'a',
    payload: { give: '2026-12-05', take: '2026-12-12' },
    status: 'proposed',
    createdAt: serverTimestamp(),
    ...over,
  };
}

function newExpense(over: Record<string, unknown> = {}) {
  return {
    paidBy: 'a',
    amountCents: 4320,
    currency: 'USD',
    merchant: 'Pharmacy',
    date: '2026-11-28',
    category: 'medical',
    status: 'requested',
    extractedBy: 'ON_DEVICE',
    createdAt: serverTimestamp(),
    ...over,
  };
}

beforeAll(async () => {
  setLogLevel('error');
  env = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { rules: readFileSync(RULES_PATH, 'utf8') },
  });
});

afterAll(async () => {
  await env?.cleanup();
});

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const admin = ctx.firestore() as unknown as Firestore;
    await setDoc(doc(admin, 'families', REAL), familyDoc(MAYA, DAN, [MAYA, DAN], false));
    await setDoc(doc(admin, 'families', DEMO), familyDoc(MAYA, 'bot', [MAYA], true));
    await setDoc(doc(admin, 'families', NODEMO_BOT), familyDoc(MAYA, 'bot', [MAYA], false));
    await setDoc(doc(admin, 'families', CLAIMED), familyDoc(MAYA, CLAIMER, [MAYA, CLAIMER], true));
    await setDoc(doc(admin, 'families', OTHER), familyDoc(OTHER_A, OTHER_B, [OTHER_A, OTHER_B], false));

    await setDoc(doc(admin, 'families', REAL, 'messages', 'm1'), seededMessage('b', DAN));
    await setDoc(doc(admin, 'families', OTHER, 'messages', 'm1'), seededMessage('a', OTHER_A));

    await setDoc(doc(admin, 'families', REAL, 'proposals', 'p-a'), seededProposal('a'));
    await setDoc(doc(admin, 'families', REAL, 'proposals', 'p-b'), seededProposal('b'));
    await setDoc(doc(admin, 'families', REAL, 'proposals', 'p-done'), {
      ...seededProposal('b', 'accepted'),
      decidedBy: 'a',
      decidedAt: Timestamp.fromMillis(Date.UTC(2026, 10, 28, 12)),
    });
    await setDoc(doc(admin, 'families', DEMO, 'proposals', 'p-bot'), seededProposal('b'));
    await setDoc(doc(admin, 'families', DEMO, 'proposals', 'p-maya'), seededProposal('a'));
    await setDoc(doc(admin, 'families', DEMO, 'expenses', 'x-maya'), seededExpense('a'));
    await setDoc(doc(admin, 'families', CLAIMED, 'proposals', 'p-maya'), seededProposal('a'));
    await setDoc(doc(admin, 'families', CLAIMED, 'expenses', 'x-maya'), seededExpense('a'));

    await setDoc(doc(admin, 'families', REAL, 'expenses', 'x-a'), seededExpense('a'));
    await setDoc(doc(admin, 'families', REAL, 'expenses', 'x-b'), seededExpense('b'));
    await setDoc(doc(admin, 'families', REAL, 'expenses', 'x-paid'), seededExpense('b', 'paid'));

    await setDoc(doc(admin, 'invites', 'ABC234'), {
      fid: REAL,
      createdBy: MAYA,
      expiresAt: Timestamp.fromMillis(Date.UTC(2026, 11, 6)),
    });
    await setDoc(doc(admin, 'users', MAYA), { fids: [REAL, DEMO], fcmTokens: ['token-1'] });
  });
});

describe('family reads', () => {
  test('member reads the family doc', async () => {
    await assertSucceeds(getDoc(doc(db(MAYA), 'families', REAL)));
    await assertSucceeds(getDoc(doc(db(DAN), 'families', REAL)));
  });

  test('member reads messages, proposals and expenses', async () => {
    await assertSucceeds(getDocs(collection(db(DAN), 'families', REAL, 'messages')));
    await assertSucceeds(getDoc(doc(db(MAYA), 'families', REAL, 'messages', 'm1')));
    await assertSucceeds(getDocs(collection(db(MAYA), 'families', REAL, 'proposals')));
    await assertSucceeds(getDocs(collection(db(MAYA), 'families', REAL, 'expenses')));
  });

  test('member lists own families with an array-contains query', async () => {
    await assertSucceeds(
      getDocs(query(collection(db(MAYA), 'families'), where('memberUids', 'array-contains', MAYA))),
    );
  });

  test('non-member cannot read the family doc', async () => {
    await assertFails(getDoc(doc(db(STRANGER), 'families', REAL)));
  });

  test('unauthenticated caller cannot read the family doc or messages', async () => {
    await assertFails(getDoc(doc(db(null), 'families', REAL)));
    await assertFails(getDocs(collection(db(null), 'families', REAL, 'messages')));
  });

  test('stranger cannot read messages', async () => {
    await assertFails(getDocs(collection(db(STRANGER), 'families', REAL, 'messages')));
    await assertFails(getDoc(doc(db(STRANGER), 'families', REAL, 'messages', 'm1')));
  });

  test('stranger cannot read proposals or expenses', async () => {
    await assertFails(getDocs(collection(db(STRANGER), 'families', REAL, 'proposals')));
    await assertFails(getDocs(collection(db(STRANGER), 'families', REAL, 'expenses')));
  });

  test('member cannot read another family', async () => {
    await assertFails(getDoc(doc(db(MAYA), 'families', OTHER)));
    await assertFails(getDocs(collection(db(MAYA), 'families', OTHER, 'messages')));
    await assertFails(getDoc(doc(db(MAYA), 'families', OTHER, 'messages', 'm1')));
  });

  test('listing all families is denied', async () => {
    await assertFails(getDocs(collection(db(MAYA), 'families')));
  });

  test('the bot seat is not a reader', async () => {
    await assertFails(getDoc(doc(db('bot'), 'families', DEMO)));
    await assertFails(getDocs(collection(db('bot'), 'families', DEMO, 'messages')));
  });
});

describe('messages', () => {
  const messages = (uid: string | null, fid = REAL) => collection(db(uid), 'families', fid, 'messages');

  test('seat a creates own message with createdAt = request.time', async () => {
    await assertSucceeds(addDoc(messages(MAYA), newMessage()));
  });

  test('seat b creates own message', async () => {
    await assertSucceeds(addDoc(messages(DAN), newMessage({ authorSeat: 'b', authorUid: DAN })));
  });

  test('message with refId and every enum value is accepted', async () => {
    await assertSucceeds(
      addDoc(messages(MAYA), newMessage({ kind: 'swap', refId: 'p-a', assist: 'accepted', checkedBy: 'IN_CLOUD' })),
    );
    await assertSucceeds(addDoc(messages(MAYA), newMessage({ kind: 'expense', assist: 'edited', checkedBy: 'RULES' })));
    await assertSucceeds(addDoc(messages(MAYA), newMessage({ checkedBy: 'DEVICE_THEN_CLOUD' })));
  });

  test('an unknown checkedBy value is rejected', async () => {
    await assertFails(addDoc(messages(MAYA), newMessage({ checkedBy: 'SOMEONE_ELSE' })));
  });

  test('system messages are server-only', async () => {
    await assertFails(addDoc(messages(MAYA), newMessage({ kind: 'system', checkedBy: 'NONE' })));
  });

  test('seat a cannot write as seat b', async () => {
    await assertFails(addDoc(messages(MAYA), newMessage({ authorSeat: 'b' })));
    await assertFails(addDoc(messages(MAYA), newMessage({ authorSeat: 'b', authorUid: DAN })));
  });

  test('authorUid must be the caller', async () => {
    await assertFails(addDoc(messages(MAYA), newMessage({ authorUid: DAN })));
    await assertFails(addDoc(messages(DAN), newMessage({ authorSeat: 'b', authorUid: 'bot' })));
  });

  test('stranger and unauthenticated callers cannot create messages', async () => {
    await assertFails(addDoc(messages(STRANGER), newMessage({ authorUid: STRANGER })));
    await assertFails(addDoc(messages(null), newMessage()));
  });

  test('member of another family cannot post into this one', async () => {
    await assertFails(addDoc(messages(OTHER_A), newMessage({ authorUid: OTHER_A })));
  });

  test('demo family with bot seat: seat a writes as the bot', async () => {
    await assertSucceeds(addDoc(messages(MAYA, DEMO), newMessage({ authorSeat: 'b', authorUid: 'bot' })));
    await assertSucceeds(addDoc(messages(MAYA, DEMO), newMessage()));
  });

  test('bot write denied in a non-demo family', async () => {
    await assertFails(addDoc(messages(MAYA, NODEMO_BOT), newMessage({ authorSeat: 'b', authorUid: 'bot' })));
    await assertFails(addDoc(messages(MAYA, REAL), newMessage({ authorSeat: 'b', authorUid: 'bot' })));
  });

  test('bot write denied once seat b is claimed by a real uid', async () => {
    await assertFails(addDoc(messages(MAYA, CLAIMED), newMessage({ authorSeat: 'b', authorUid: 'bot' })));
    await assertSucceeds(
      addDoc(messages(CLAIMER, CLAIMED), newMessage({ authorSeat: 'b', authorUid: CLAIMER })),
    );
  });

  test('bot authorUid is only valid on seat b', async () => {
    await assertFails(addDoc(messages(MAYA, DEMO), newMessage({ authorSeat: 'a', authorUid: 'bot' })));
  });

  test('a caller authenticated as "bot" gets no seat', async () => {
    await assertFails(addDoc(messages('bot', DEMO), newMessage({ authorSeat: 'b', authorUid: 'bot' })));
  });

  test('update of a message is denied', async () => {
    const ref = doc(db(DAN), 'families', REAL, 'messages', 'm1');
    await assertFails(updateDoc(ref, { text: 'edited' }));
    await assertFails(updateDoc(doc(db(MAYA), 'families', REAL, 'messages', 'm1'), { text: 'edited' }));
  });

  test('delete of a message is denied', async () => {
    await assertFails(deleteDoc(doc(db(DAN), 'families', REAL, 'messages', 'm1')));
    await assertFails(deleteDoc(doc(db(MAYA), 'families', REAL, 'messages', 'm1')));
  });

  test('overwriting an existing message with set is denied', async () => {
    await assertFails(
      setDoc(doc(db(DAN), 'families', REAL, 'messages', 'm1'), newMessage({ authorSeat: 'b', authorUid: DAN })),
    );
  });

  test('create with integrity is denied', async () => {
    await assertFails(
      addDoc(messages(MAYA), newMessage({ integrity: { seq: 2, hash: 'a'.repeat(64), prevHash: 'f'.repeat(64) } })),
    );
  });

  test('message with an extra field is rejected', async () => {
    await assertFails(addDoc(messages(MAYA), newMessage({ edited: true })));
  });

  test('message missing a required field is rejected', async () => {
    const { checkedBy: _omit, ...withoutCheckedBy } = newMessage();
    await assertFails(addDoc(messages(MAYA), withoutCheckedBy));
  });

  test('message with createdAt != request.time is rejected', async () => {
    await assertFails(addDoc(messages(MAYA), newMessage({ createdAt: Timestamp.fromMillis(Date.now() - 60_000) })));
    await assertFails(addDoc(messages(MAYA), newMessage({ createdAt: Timestamp.fromMillis(Date.now() + 60_000) })));
  });

  test('message text of 4000 chars is accepted, 4001 rejected', async () => {
    await assertSucceeds(addDoc(messages(MAYA), newMessage({ text: 'x'.repeat(4000) })));
    await assertFails(addDoc(messages(MAYA), newMessage({ text: 'x'.repeat(4001) })));
  });

  test('message enums are validated', async () => {
    await assertFails(addDoc(messages(MAYA), newMessage({ kind: 'note' })));
    await assertFails(addDoc(messages(MAYA), newMessage({ assist: 'rewritten' })));
    await assertFails(addDoc(messages(MAYA), newMessage({ checkedBy: 'SERVER' })));
    await assertFails(addDoc(messages(MAYA), newMessage({ authorSeat: 'c' })));
    await assertFails(addDoc(messages(MAYA), newMessage({ text: 42 })));
  });
});

describe('proposals', () => {
  const proposals = (uid: string | null, fid = REAL) => collection(db(uid), 'families', fid, 'proposals');
  const proposal = (uid: string, pid: string, fid = REAL) => doc(db(uid), 'families', fid, 'proposals', pid);
  const decision = (status: string, decidedBy: string) => ({ status, decidedBy, decidedAt: serverTimestamp() });

  test('member creates a proposal as own seat with status proposed', async () => {
    await assertSucceeds(addDoc(proposals(MAYA), newProposal()));
    await assertSucceeds(
      addDoc(
        proposals(DAN),
        newProposal({
          type: 'event',
          proposedBy: 'b',
          payload: { title: 'Recital', date: '2026-12-10', time: '18:00', child: 'Ava', note: 'gym' },
        }),
      ),
    );
  });

  test('demo bot (driven by seat a) answers Maya proposals as seat b only', async () => {
    await assertSucceeds(updateDoc(proposal(MAYA, 'p-maya', DEMO), decision('accepted', 'b')));
    await assertFails(updateDoc(proposal(MAYA, 'p-bot', DEMO), decision('accepted', 'b')));
  });

  test('bot answering stops once seat b is held by a person', async () => {
    await assertFails(updateDoc(proposal(MAYA, 'p-maya', CLAIMED), decision('accepted', 'b')));
    await assertSucceeds(updateDoc(proposal(CLAIMER, 'p-maya', CLAIMED), decision('declined', 'b')));
  });

  test('proposal as the other seat is denied', async () => {
    await assertFails(addDoc(proposals(MAYA), newProposal({ proposedBy: 'b' })));
  });

  test('proposal created already decided is denied', async () => {
    await assertFails(addDoc(proposals(MAYA), newProposal({ status: 'accepted' })));
    await assertFails(
      addDoc(proposals(MAYA), newProposal({ decidedBy: 'a', decidedAt: serverTimestamp() })),
    );
  });

  test('proposal with an unknown field or payload key is denied', async () => {
    await assertFails(addDoc(proposals(MAYA), newProposal({ priority: 1 })));
    await assertFails(addDoc(proposals(MAYA), newProposal({ payload: { give: '2026-12-05', bribe: 'yes' } })));
    await assertFails(addDoc(proposals(MAYA), newProposal({ type: 'ultimatum' })));
  });

  test('stranger cannot create a proposal', async () => {
    await assertFails(addDoc(proposals(STRANGER), newProposal()));
  });

  test('demo family with bot seat: seat a proposes as the bot', async () => {
    await assertSucceeds(addDoc(proposals(MAYA, DEMO), newProposal({ proposedBy: 'b' })));
    await assertFails(addDoc(proposals(MAYA, CLAIMED), newProposal({ proposedBy: 'b' })));
    await assertFails(addDoc(proposals(MAYA, NODEMO_BOT), newProposal({ proposedBy: 'b' })));
  });

  test('other seat accepts with decidedBy = own seat and decidedAt = request.time', async () => {
    await assertSucceeds(updateDoc(proposal(DAN, 'p-a'), decision('accepted', 'b')));
  });

  test('other seat declines', async () => {
    await assertSucceeds(updateDoc(proposal(MAYA, 'p-b'), decision('declined', 'a')));
  });

  test('seat a decides a bot proposal in the demo family', async () => {
    await assertSucceeds(updateDoc(proposal(MAYA, 'p-bot', DEMO), decision('accepted', 'a')));
  });

  test('proposer accepting own proposal is denied', async () => {
    await assertFails(updateDoc(proposal(MAYA, 'p-a'), decision('accepted', 'a')));
    await assertFails(updateDoc(proposal(MAYA, 'p-a'), decision('accepted', 'b')));
  });

  test('decision must name the decider seat and use request.time', async () => {
    await assertFails(updateDoc(proposal(DAN, 'p-a'), decision('accepted', 'a')));
    await assertFails(
      updateDoc(proposal(DAN, 'p-a'), {
        status: 'accepted',
        decidedBy: 'b',
        decidedAt: Timestamp.fromMillis(Date.now() - 3_600_000),
      }),
    );
    await assertFails(updateDoc(proposal(DAN, 'p-a'), { status: 'accepted' }));
  });

  test('decision can only set accepted or declined', async () => {
    await assertFails(updateDoc(proposal(DAN, 'p-a'), decision('proposed', 'b')));
    await assertFails(updateDoc(proposal(DAN, 'p-a'), decision('maybe', 'b')));
  });

  test('other seat cannot change the payload while deciding', async () => {
    await assertFails(
      updateDoc(proposal(DAN, 'p-a'), { ...decision('accepted', 'b'), payload: { give: '2026-12-25' } }),
    );
    await assertFails(updateDoc(proposal(DAN, 'p-a'), { 'payload.note': 'changed' }));
  });

  test('a decided proposal cannot be decided again', async () => {
    await assertFails(updateDoc(proposal(MAYA, 'p-done'), decision('declined', 'a')));
  });

  test('stranger cannot decide and nobody deletes', async () => {
    await assertFails(updateDoc(proposal(STRANGER, 'p-a'), decision('accepted', 'b')));
    await assertFails(deleteDoc(proposal(MAYA, 'p-a')));
    await assertFails(deleteDoc(proposal(DAN, 'p-a')));
  });
});

describe('expenses', () => {
  const expenses = (uid: string | null, fid = REAL) => collection(db(uid), 'families', fid, 'expenses');
  const expense = (uid: string, xid: string, fid = REAL) => doc(db(uid), 'families', fid, 'expenses', xid);

  test('payer seat creates a requested expense', async () => {
    await assertSucceeds(addDoc(expenses(MAYA), newExpense()));
    await assertSucceeds(addDoc(expenses(DAN), newExpense({ paidBy: 'b', category: 'school', extractedBy: 'IN_CLOUD' })));
  });

  test('demo bot settles Maya expenses; not once seat b is held', async () => {
    await assertSucceeds(updateDoc(expense(MAYA, 'x-maya', DEMO), { status: 'paid' }));
    await assertFails(updateDoc(expense(MAYA, 'x-maya', CLAIMED), { status: 'paid' }));
    await assertSucceeds(updateDoc(expense(CLAIMER, 'x-maya', CLAIMED), { status: 'paid' }));
  });

  test('expense paid by the other seat is denied', async () => {
    await assertFails(addDoc(expenses(MAYA), newExpense({ paidBy: 'b' })));
  });

  test('expense created as paid is denied', async () => {
    await assertFails(addDoc(expenses(MAYA), newExpense({ status: 'paid' })));
  });

  test('amountCents must be an int in (0, 10,000,000)', async () => {
    await assertFails(addDoc(expenses(MAYA), newExpense({ amountCents: 0 })));
    await assertFails(addDoc(expenses(MAYA), newExpense({ amountCents: -500 })));
    await assertFails(addDoc(expenses(MAYA), newExpense({ amountCents: 43.2 })));
    await assertFails(addDoc(expenses(MAYA), newExpense({ amountCents: 10_000_000 })));
    await assertFails(addDoc(expenses(MAYA), newExpense({ amountCents: '4320' })));
    await assertSucceeds(addDoc(expenses(MAYA), newExpense({ amountCents: 9_999_999 })));
  });

  test('expense fields and enums are validated', async () => {
    await assertFails(addDoc(expenses(MAYA), newExpense({ currency: 'EUR' })));
    await assertFails(addDoc(expenses(MAYA), newExpense({ category: 'vacation' })));
    await assertFails(addDoc(expenses(MAYA), newExpense({ extractedBy: 'GUESS' })));
    await assertFails(addDoc(expenses(MAYA), newExpense({ date: 'Nov 28' })));
    await assertFails(addDoc(expenses(MAYA), newExpense({ note: 'extra' })));
    await assertFails(addDoc(expenses(MAYA), newExpense({ createdAt: Timestamp.fromMillis(Date.now() - 60_000) })));
  });

  test('stranger cannot create an expense', async () => {
    await assertFails(addDoc(expenses(STRANGER), newExpense()));
  });

  test('demo family with bot seat: seat a files an expense as the bot', async () => {
    await assertSucceeds(addDoc(expenses(MAYA, DEMO), newExpense({ paidBy: 'b' })));
    await assertFails(addDoc(expenses(MAYA, CLAIMED), newExpense({ paidBy: 'b' })));
    await assertFails(addDoc(expenses(MAYA, NODEMO_BOT), newExpense({ paidBy: 'b' })));
  });

  test('other seat marks the expense paid', async () => {
    await assertSucceeds(updateDoc(expense(DAN, 'x-a'), { status: 'paid' }));
    await assertSucceeds(updateDoc(expense(MAYA, 'x-b'), { status: 'paid' }));
  });

  test('payer cannot mark own expense paid', async () => {
    await assertFails(updateDoc(expense(MAYA, 'x-a'), { status: 'paid' }));
  });

  test('amount change is denied, alone or with the status change', async () => {
    await assertFails(updateDoc(expense(DAN, 'x-a'), { amountCents: 100 }));
    await assertFails(updateDoc(expense(DAN, 'x-a'), { status: 'paid', amountCents: 100 }));
    await assertFails(updateDoc(expense(MAYA, 'x-a'), { amountCents: 100 }));
  });

  test('status can only move requested -> paid', async () => {
    await assertFails(updateDoc(expense(MAYA, 'x-paid'), { status: 'requested' }));
    await assertFails(updateDoc(expense(DAN, 'x-a'), { status: 'disputed' }));
  });

  test('stranger cannot mark paid and nobody deletes', async () => {
    await assertFails(updateDoc(expense(STRANGER, 'x-a'), { status: 'paid' }));
    await assertFails(deleteDoc(expense(MAYA, 'x-a')));
    await assertFails(deleteDoc(expense(DAN, 'x-a')));
  });
});

describe('server-only documents', () => {
  test('member cannot update, overwrite or delete the family doc', async () => {
    await assertFails(updateDoc(doc(db(MAYA), 'families', REAL), { 'names.b': 'Daniel' }));
    await assertFails(updateDoc(doc(db(MAYA), 'families', REAL), { chainHead: { seq: 99, hash: 'x' } }));
    await assertFails(updateDoc(doc(db(MAYA), 'families', DEMO), { 'seats.b': STRANGER }));
    await assertFails(setDoc(doc(db(MAYA), 'families', REAL), familyDoc(MAYA, DAN, [MAYA, DAN], false)));
    await assertFails(deleteDoc(doc(db(MAYA), 'families', REAL)));
  });

  test('client cannot create a family', async () => {
    await assertFails(setDoc(doc(db(STRANGER), 'families', 'fam-new'), familyDoc(STRANGER, 'bot', [STRANGER], false)));
  });

  test('stranger cannot add themselves to a family', async () => {
    await assertFails(updateDoc(doc(db(STRANGER), 'families', REAL), { memberUids: arrayUnion(STRANGER) }));
  });

  test('invites are not client-readable', async () => {
    await assertFails(getDoc(doc(db(MAYA), 'invites', 'ABC234')));
    await assertFails(getDoc(doc(db(STRANGER), 'invites', 'ABC234')));
    await assertFails(getDocs(collection(db(MAYA), 'invites')));
  });

  test('invites are not client-writable', async () => {
    await assertFails(
      setDoc(doc(db(MAYA), 'invites', 'XYZ789'), { fid: REAL, createdBy: MAYA, expiresAt: Timestamp.now() }),
    );
    await assertFails(updateDoc(doc(db(MAYA), 'invites', 'ABC234'), { fid: OTHER }));
    await assertFails(deleteDoc(doc(db(MAYA), 'invites', 'ABC234')));
  });

  test('unknown collections are denied', async () => {
    await assertFails(getDoc(doc(db(MAYA), 'admin', 'config')));
    await assertFails(setDoc(doc(db(MAYA), 'families', REAL, 'notes', 'n1'), { text: 'x' }));
    await assertFails(getDocs(collection(db(MAYA), 'families', REAL, 'notes')));
  });
});

describe('users', () => {
  const user = (callerUid: string | null, uid: string) => doc(db(callerUid), 'users', uid);

  test('owner reads own user doc; others cannot', async () => {
    await assertSucceeds(getDoc(user(MAYA, MAYA)));
    await assertFails(getDoc(user(DAN, MAYA)));
    await assertFails(getDoc(user(null, MAYA)));
  });

  test('owner creates own doc with fcmTokens only', async () => {
    await assertSucceeds(setDoc(user(DAN, DAN), { fcmTokens: ['token-dan'] }));
  });

  test('owner cannot create with fids', async () => {
    await assertFails(setDoc(user(DAN, DAN), { fcmTokens: ['token-dan'], fids: [REAL] }));
    await assertFails(setDoc(user(DAN, DAN), { fids: [REAL] }));
  });

  test('owner updates fcmTokens', async () => {
    await assertSucceeds(updateDoc(user(MAYA, MAYA), { fcmTokens: arrayUnion('token-2') }));
    await assertSucceeds(setDoc(user(MAYA, MAYA), { fcmTokens: ['token-3'] }, { merge: true }));
  });

  test('owner cannot change fids', async () => {
    await assertFails(updateDoc(user(MAYA, MAYA), { fids: [REAL, OTHER] }));
    await assertFails(updateDoc(user(MAYA, MAYA), { fids: arrayUnion(OTHER), fcmTokens: ['token-2'] }));
  });

  test('fcmTokens must be a list of at most 10', async () => {
    const ten = Array.from({ length: 10 }, (_, i) => `t${i}`);
    await assertSucceeds(updateDoc(user(MAYA, MAYA), { fcmTokens: ten }));
    await assertFails(updateDoc(user(MAYA, MAYA), { fcmTokens: [...ten, 't10'] }));
    await assertFails(setDoc(user(DAN, DAN), { fcmTokens: 'token-dan' }));
  });

  test('nobody writes another user doc and owner cannot delete', async () => {
    await assertFails(setDoc(user(STRANGER, DAN), { fcmTokens: ['evil'] }));
    await assertFails(updateDoc(user(DAN, MAYA), { fcmTokens: ['evil'] }));
    await assertFails(deleteDoc(user(MAYA, MAYA)));
  });
});
