import { onDocumentCreated } from 'firebase-functions/firestore';
import { logger } from 'firebase-functions';
import { FieldValue, getFirestore, type Firestore } from 'firebase-admin/firestore';
import { getMessaging } from 'firebase-admin/messaging';
import type { Seat } from '@lowercase/shared';
import { BOT, REGION } from './common.js';

export interface Push {
  title: string;
  body: string;
  data: Record<string, string>;
}

/** Delivers one push to a set of device tokens and reports which tokens are dead. */
export interface PushSender {
  send(tokens: string[], push: Push): Promise<{ invalidTokens: string[] }>;
}

export interface FamilyForPush {
  seats: { a?: string; b?: string };
  names?: { a?: string; b?: string };
  demo?: boolean;
}

export interface MessageForPush {
  authorSeat: Seat;
  authorUid: string;
  kind: string;
  text: string;
  integrity?: unknown;
}

/**
 * Who to notify about a new message, and with what. The text itself never goes into the
 * push: lock screens and notification logs are not part of the record.
 */
export function planNotification(fid: string, mid: string, family: FamilyForPush, message: MessageForPush): { recipientUid: string; push: Push } | null {
  // Created with integrity already set = written by the server (demo seed), not a new message.
  if (message.integrity) return null;
  // The demo bot's lines are written by the demo owner's own client.
  if (message.authorUid === BOT) return null;
  const otherSeat: Seat = message.authorSeat === 'a' ? 'b' : 'a';
  const recipientUid = family.seats?.[otherSeat];
  if (!recipientUid || recipientUid === BOT || recipientUid === message.authorUid) return null;
  const name = family.names?.[message.authorSeat]?.trim();
  return {
    recipientUid,
    push: { title: name || 'Your co-parent', body: 'New message', data: { type: 'message', fid, mid } },
  };
}

const DEAD_TOKEN_CODES = new Set(['messaging/registration-token-not-registered', 'messaging/invalid-registration-token']);

export function invalidTokensFrom(tokens: string[], responses: { success: boolean; error?: { code: string } }[]): string[] {
  return tokens.filter((_, i) => {
    const r = responses[i];
    return r !== undefined && !r.success && r.error !== undefined && DEAD_TOKEN_CODES.has(r.error.code);
  });
}

export const fcmSender: PushSender = {
  async send(tokens, push) {
    const res = await getMessaging().sendEachForMulticast({
      tokens,
      notification: { title: push.title, body: push.body },
      data: push.data,
      android: { priority: 'high' },
    });
    return { invalidTokens: invalidTokensFrom(tokens, res.responses) };
  },
};

/** Sends `push` to every registered device of `uid` and drops tokens FCM no longer accepts. */
export async function pushToUser(db: Firestore, sender: PushSender, uid: string, push: Push): Promise<{ sent: number; pruned: number }> {
  const userRef = db.doc(`users/${uid}`);
  const snap = await userRef.get();
  const raw: unknown = snap.get('fcmTokens');
  const tokens = Array.isArray(raw) ? [...new Set(raw.filter((t): t is string => typeof t === 'string' && t.length > 0))] : [];
  if (tokens.length === 0) return { sent: 0, pruned: 0 };
  const { invalidTokens } = await sender.send(tokens, push);
  if (invalidTokens.length > 0) {
    await userRef.update({ fcmTokens: FieldValue.arrayRemove(...invalidTokens) });
  }
  return { sent: tokens.length, pruned: invalidTokens.length };
}

export async function notifyCoParentHandler(db: Firestore, sender: PushSender, fid: string, mid: string, message: MessageForPush): Promise<void> {
  const famSnap = await db.doc(`families/${fid}`).get();
  if (!famSnap.exists) return;
  const plan = planNotification(fid, mid, famSnap.data() as FamilyForPush, message);
  if (!plan) return;
  await pushToUser(db, sender, plan.recipientUid, plan.push);
}

export const notifyCoParent = onDocumentCreated({ document: 'families/{fid}/messages/{mid}', region: REGION }, async (event) => {
  const data = event.data?.data();
  if (!data) return;
  try {
    await notifyCoParentHandler(getFirestore(), fcmSender, event.params.fid, event.params.mid, data as MessageForPush);
  } catch (err) {
    // A failed push must not fail the message; the thread is the source of truth.
    logger.warn('notifyCoParent: push failed', { fid: event.params.fid, mid: event.params.mid, err: String(err) });
  }
});
