import { EntityManager } from 'typeorm';
import { NotificationsService } from '../notifications/notifications.service';

/** Tells everyone who asked for a book what happened to the suggestion. */
export async function notifyVoters(
  manager: EntityManager,
  notifications: NotificationsService,
  organizationId: string,
  libraryId: string,
  suggestionId: string,
  message: { eventType: string; title: string; body: string; payload?: Record<string, unknown> },
): Promise<void> {
  const voters = await manager.query(`SELECT "user_id" FROM "purchase_suggestion_votes" WHERE "suggestion_id" = $1`, [suggestionId]);
  for (const { user_id: userId } of voters) {
    await notifications.createNotification(
      organizationId,
      { ...message, userId, libraryId, dedupeKey: `${message.eventType}-${suggestionId}-${userId}` },
      manager,
    );
  }
}

/**
 * Closes the ordered suggestions a newly added book answers: the one it was added
 * for, and any with the same ISBN. Runs in the transaction that adds the copies.
 */
export async function receiveSuggestions(
  manager: EntityManager,
  notifications: NotificationsService | undefined,
  organizationId: string,
  book: { libraryId: string; bookId: string; isbn?: string; suggestionId?: string },
): Promise<void> {
  const [received] = await manager.query(
    `UPDATE "purchase_suggestions" SET "status" = 'RECEIVED', "book_id" = $2, "updated_at" = NOW()
     WHERE "library_id" = $1 AND "status" = 'ORDERED' AND ("suggestion_id" = $3::uuid OR "isbn" = $4)
     RETURNING "suggestion_id", "title"`,
    [book.libraryId, book.bookId, book.suggestionId ?? null, book.isbn ?? null],
  );
  if (!notifications) return;
  for (const s of received) {
    await notifyVoters(manager, notifications, organizationId, book.libraryId, s.suggestion_id, {
      eventType: 'SUGGESTION_RECEIVED',
      title: `Now in the library: ${s.title}`,
      body: `"${s.title}", which you asked for, has arrived.`,
      payload: { bookId: book.bookId },
    });
  }
}
