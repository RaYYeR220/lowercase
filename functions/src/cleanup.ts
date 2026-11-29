import { onSchedule } from 'firebase-functions/scheduler';
import { logger } from 'firebase-functions';
import { getFirestore, Timestamp, type Firestore } from 'firebase-admin/firestore';
import { BOT, MINUTE, REGION, type FamilyDoc } from './common.js';
import { eraseFamily } from './family.js';
import { releaseInTx } from './seat.js';

/** Preview data retention: everything is erased from this instant on. */
export const RETENTION_CUTOFF = new Date('2027-01-31T00:00:00Z');
/** A human in the demo co-parent seat who has been quiet this long hands it back to the bot. */
export const SEAT_IDLE_MS = 30 * MINUTE;

export interface CleanupSummary {
  purged: boolean;
  demosDeleted: number;
  seatsReleased: number;
  invitesDeleted: number;
}

export async function cleanupExpiredHandler(db: Firestore, now: Date): Promise<CleanupSummary> {
  if (now.getTime() >= RETENTION_CUTOFF.getTime()) {
    for (const name of ['families', 'invites', 'users']) await db.recursiveDelete(db.collection(name));
    return { purged: true, demosDeleted: 0, seatsReleased: 0, invitesDeleted: 0 };
  }

  const nowTs = Timestamp.fromDate(now);
  let demosDeleted = 0;
  // Only demo families carry `expiresAt`; the demo check is a second guard.
  const expired = await db.collection('families').where('expiresAt', '<', nowTs).get();
  for (const doc of expired.docs) {
    if (doc.get('demo') !== true) continue;
    await eraseFamily(db, doc.id, doc.data() as FamilyDoc);
    demosDeleted++;
  }

  let seatsReleased = 0;
  const idleBefore = now.getTime() - SEAT_IDLE_MS;
  const idle = await db.collection('families').where('seatHeldAt', '<', Timestamp.fromMillis(idleBefore)).get();
  for (const doc of idle.docs) {
    const released = await db.runTransaction(async (tx) => {
      const snap = await tx.get(doc.ref);
      const fam = snap.data() as FamilyDoc | undefined;
      const holder = fam?.seats?.b;
      if (!fam || fam.demo !== true || !holder || holder === BOT) return false;
      if (!fam.seatHeldAt || fam.seatHeldAt.toMillis() >= idleBefore) return false;
      releaseInTx(tx, db, doc.ref, doc.id, holder);
      return true;
    });
    if (released) seatsReleased++;
  }

  const staleInvites = await db.collection('invites').where('expiresAt', '<', nowTs).get();
  const writer = db.bulkWriter();
  for (const inv of staleInvites.docs) void writer.delete(inv.ref);
  await writer.close();

  return { purged: false, demosDeleted, seatsReleased, invitesDeleted: staleInvites.size };
}

export const cleanupExpired = onSchedule({ schedule: 'every 60 minutes', region: REGION, timeZone: 'Etc/UTC' }, async () => {
  const summary = await cleanupExpiredHandler(getFirestore(), new Date());
  logger.info('cleanupExpired', summary);
});
