import { onDocumentCreated } from 'firebase-functions/firestore';
import { logger } from 'firebase-functions';
import { FieldValue, getFirestore, Timestamp, type Firestore } from 'firebase-admin/firestore';
import { GENESIS_HASH, canonicalMessage, chainHash, type Seat } from '@lowercase/shared';
import { BOT, REGION, type FamilyDoc } from './common.js';

export interface ChainHead {
  seq: number;
  hash: string;
}

export interface Integrity {
  seq: number;
  hash: string;
  prevHash: string;
}

export interface ChainInput {
  authorSeat: Seat;
  kind: string;
  text: string;
  refId?: string | null;
  createdAtMillis: number;
}

/** The integrity link for the message that follows `head`. */
export async function nextIntegrity(head: ChainHead, m: ChainInput): Promise<Integrity> {
  const hash = await chainHash(head.hash, canonicalMessage(m));
  return { seq: head.seq + 1, hash, prevHash: head.hash };
}

/**
 * Appends a message to its family's record chain. Runs in a transaction on the family's
 * `chainHead`, so concurrent messages get distinct, consecutive `seq` values, and a message
 * that already has `integrity` (seeded, or a retried delivery) is left alone.
 */
export async function chainMessageHandler(db: Firestore, fid: string, mid: string): Promise<'chained' | 'skipped'> {
  const famRef = db.doc(`families/${fid}`);
  const msgRef = famRef.collection('messages').doc(mid);
  return db.runTransaction(async (tx) => {
    const [famSnap, msgSnap] = await Promise.all([tx.get(famRef), tx.get(msgRef)]);
    if (!famSnap.exists || !msgSnap.exists) return 'skipped';
    const msg = msgSnap.data()!;
    if (msg.integrity) return 'skipped';

    const createdAt = msg.createdAt;
    if (!(createdAt instanceof Timestamp) || (msg.authorSeat !== 'a' && msg.authorSeat !== 'b')) {
      logger.error('chainMessage: message cannot be chained', { fid, mid });
      return 'skipped';
    }
    const fam = famSnap.data() as FamilyDoc;
    const head: ChainHead = fam.chainHead ?? { seq: 0, hash: GENESIS_HASH };
    const integrity = await nextIntegrity(head, {
      authorSeat: msg.authorSeat,
      kind: String(msg.kind),
      text: String(msg.text),
      refId: typeof msg.refId === 'string' ? msg.refId : null,
      createdAtMillis: createdAt.toMillis(),
    });

    tx.update(msgRef, { integrity });
    const famUpdate: Record<string, unknown> = { chainHead: { seq: integrity.seq, hash: integrity.hash } };
    // A human holding the demo co-parent seat stays seated while they keep writing.
    const holder = fam.seats?.b;
    if (fam.demo === true && msg.authorSeat === 'b' && holder && holder !== BOT && msg.authorUid === holder) {
      famUpdate.seatHeldAt = FieldValue.serverTimestamp();
    }
    tx.update(famRef, famUpdate);
    return 'chained';
  });
}

// Retried on failure: the handler is idempotent, and a message without integrity would leave a gap in the record.
export const chainMessage = onDocumentCreated({ document: 'families/{fid}/messages/{mid}', region: REGION, retry: true }, async (event) => {
  await chainMessageHandler(getFirestore(), event.params.fid, event.params.mid);
});
