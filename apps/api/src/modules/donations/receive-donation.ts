import { EntityManager } from 'typeorm';
import { NotificationsService } from '../notifications/notifications.service';

/** A donated book has come and is in the catalog now: its copies get the condition it was offered in, and the donor is thanked. */
export async function receiveDonation(
  manager: EntityManager,
  notifications: NotificationsService | undefined,
  organizationId: string,
  { libraryId, donationId, bookId, barcodes }: { libraryId: string; donationId: string; bookId: string; barcodes: string[] },
): Promise<void> {
  const [[donation]] = await manager.query(
    `UPDATE "book_donations" SET "status" = 'RECEIVED', "book_id" = $3, "updated_at" = NOW()
     WHERE "donation_id" = $1 AND "library_id" = $2 AND "status" = 'ACCEPTED' RETURNING "donor_user_id", "title", "condition"`,
    [donationId, libraryId, bookId],
  );
  if (!donation) return;
  await manager.query(`UPDATE "book_copies" SET "condition" = $3 WHERE "library_id" = $1 AND "barcode" = ANY($2)`, [
    libraryId,
    barcodes,
    donation.condition,
  ]);
  await notifications?.createNotification(
    organizationId,
    {
      userId: donation.donor_user_id,
      libraryId,
      eventType: 'DONATION_RECEIVED',
      title: `Thank you for "${donation.title}"`,
      body: `"${donation.title}", which you gave, is in the library now. Other readers can borrow it thanks to you.`,
      dedupeKey: `donation-received:${donationId}`,
      payload: { bookId },
    },
    manager,
  );
}
