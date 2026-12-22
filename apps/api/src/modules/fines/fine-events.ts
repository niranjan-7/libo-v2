import { EntityManager } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { FineReduction, lockOwedFines, reduceFines } from './reduce-fines';

/** Waives existing fines for amnesties that have started and haven't done so yet. Safe to call again. */
export async function startAmnesties(
  services: { audit: AuditService; notifications: NotificationsService },
  manager: EntityManager,
  organizationId: string,
  libraryId: string,
  today: string,
): Promise<number> {
  const events = await manager.query(
    `SELECT * FROM "fine_events"
     WHERE "library_id" = $1 AND "kind" = 'AMNESTY' AND "waive_up_to" > 0 AND "waived_at" IS NULL
       AND "cancelled_on" IS NULL AND $2::date BETWEEN "starts_on" AND "ends_on"
     FOR UPDATE`,
    [libraryId, today],
  );
  let waived = 0;
  for (const event of events) {
    const readers = await manager.query(
      `SELECT DISTINCT "reader_user_id" FROM "fines"
       WHERE "library_id" = $1 AND "status" IN ('UNPAID', 'PARTIALLY_PAID') ORDER BY "reader_user_id"`,
      [libraryId],
    );
    for (const { reader_user_id: readerUserId } of readers) {
      const { total, reductions } = await reduceFines(manager, { libraryId, readerUserId }, parseFloat(event.waive_up_to));
      if (total === 0) continue;
      waived += total;
      await logReductions(services.audit, manager, {
        organizationId, libraryId, actorUserId: event.created_by_user_id, reductions, reason: event.name,
      });
      await services.notifications.createNotification(
        organizationId,
        {
          userId: readerUserId,
          libraryId,
          eventType: 'FINE_WAIVED',
          title: `${event.name}: fines waived`,
          body: `${total.toFixed(2)} of your library fines has been waived.`,
          dedupeKey: `notif-amnesty-${event.event_id}-${readerUserId}`,
          payload: { eventId: event.event_id, waivedAmount: total },
        },
        manager,
      );
    }
    await manager.query(`UPDATE "fine_events" SET "waived_at" = NOW() WHERE "event_id" = $1`, [event.event_id]);
  }
  return waived;
}

export async function logReductions(
  audit: AuditService,
  manager: EntityManager,
  entry: { organizationId: string; libraryId: string; actorUserId: string; reductions: FineReduction[]; reason: string },
): Promise<void> {
  for (const { fineId, before, after } of entry.reductions) {
    await audit.log(
      entry.organizationId,
      {
        libraryId: entry.libraryId,
        actorUserId: entry.actorUserId,
        // Not WAIVE_FINE: that one can be undone from the desk.
        action: 'REDUCE_FINE',
        entityType: 'FINE',
        entityId: fineId,
        oldValue: { outstanding_amount: before },
        newValue: { outstanding_amount: after, reason: entry.reason },
      },
      manager,
    );
  }
}

export interface ReadAwayCredit {
  eventId: string;
  eventName: string;
  amount: number;
  reductions: FineReduction[];
}

/** "Read your fines away": a returned book takes a little off what its reader owes. Each book counts once. */
export async function creditReturnedBook(
  manager: EntityManager,
  loan: { libraryId: string; readerUserId: string; bookId: string; loanId: string; today: string },
): Promise<ReadAwayCredit | null> {
  const [event] = await manager.query(
    `SELECT e.* FROM "fine_events" e
     WHERE e."library_id" = $1 AND e."kind" = 'READ_AWAY' AND e."cancelled_on" IS NULL
       AND $2::date BETWEEN e."starts_on" AND e."ends_on"
       AND NOT EXISTS (
         SELECT 1 FROM "fine_event_credits" c
         WHERE c."event_id" = e."event_id" AND c."reader_user_id" = $3 AND c."book_id" = $4
       )`,
    [loan.libraryId, loan.today, loan.readerUserId, loan.bookId],
  );
  if (!event) return null;
  // Before adding up earlier credits, so two returns at once can't both use the last of the limit.
  await lockOwedFines(manager, loan);
  const [{ used }] = await manager.query(
    `SELECT COALESCE(SUM("amount"), 0)::float AS "used" FROM "fine_event_credits"
     WHERE "event_id" = $1 AND "reader_user_id" = $2`,
    [event.event_id, loan.readerUserId],
  );
  const { total, reductions } = await reduceFines(
    manager,
    { libraryId: loan.libraryId, readerUserId: loan.readerUserId },
    Math.min(parseFloat(event.amount_per_book), parseFloat(event.max_per_reader) - used),
  );
  if (total === 0) return null;
  await manager.query(
    `INSERT INTO "fine_event_credits" ("event_id", "reader_user_id", "book_id", "loan_id", "amount")
     VALUES ($1, $2, $3, $4, $5)`,
    [event.event_id, loan.readerUserId, loan.bookId, loan.loanId, total],
  );
  return { eventId: event.event_id, eventName: event.name, amount: total, reductions };
}

/** For undoing a return: what the book took off is owed again. */
export async function takeBackCredit(manager: EntityManager, loanId: string, credit: ReadAwayCredit): Promise<void> {
  for (const { fineId, before, after } of credit.reductions) {
    await manager.query(
      `UPDATE "fines" SET "outstanding_amount" = "outstanding_amount" + $2, "status" = 'UNPAID', "updated_at" = NOW()
       WHERE "fine_id" = $1`,
      [fineId, Math.round((before - after) * 100) / 100],
    );
  }
  await manager.query(`DELETE FROM "fine_event_credits" WHERE "event_id" = $1 AND "loan_id" = $2`, [credit.eventId, loanId]);
}

