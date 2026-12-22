/**
 * Where an organization's database holds people's data. A test compares USER_COLUMNS with the real
 * schema, so a new table with a user id can't be added without deciding what happens to it here.
 */

/** What a person's download contains; $1 is their user id. */
export const EXPORT_SECTIONS: Record<string, string> = {
  Profile: `SELECT "display_name" AS "name", "phone", "address", "created_at" AS "since" FROM "reader_profiles" WHERE "user_id" = $1`,
  Memberships: `SELECT l."name" AS "library", m."role", m."status", m."card_number" AS "card", m."joined_at" AS "joined",
      (SELECT p."name" FROM "membership_plans" p WHERE p."plan_id" = m."plan_id") AS "plan", m."plan_expires_at" AS "planEnds",
      (SELECT r."name" FROM "custom_roles" r WHERE r."role_id" = m."custom_role_id") AS "customRole"
    FROM "library_memberships" m JOIN "libraries" l USING ("library_id") WHERE m."user_id" = $1 ORDER BY m."joined_at"`,
  'Membership requests': `SELECT l."name" AS "library", r."applicant_name" AS "name", r."applicant_email" AS "email", r."notes", r."status",
      r."rejection_reason" AS "answer", r."created_at" AS "sent"
    FROM "reader_access_requests" r JOIN "libraries" l USING ("library_id") WHERE r."user_id" = $1 ORDER BY r."created_at"`,
  Loans: `SELECT l."name" AS "library", b."title", c."barcode", n."checked_out_at" AS "borrowed", n."due_at" AS "due",
      n."returned_at" AS "returned", n."status", n."extension_count" AS "renewals"
    FROM "loans" n JOIN "libraries" l USING ("library_id") JOIN "book_copies" c USING ("copy_id")
    JOIN "book_editions" e ON e."edition_id" = c."edition_id" JOIN "books" b USING ("book_id")
    WHERE n."reader_user_id" = $1 ORDER BY n."checked_out_at"`,
  Holds: `SELECT l."name" AS "library", b."title", r."status", r."created_at" AS "placed", r."fulfilled_at" AS "collected", r."cancelled_at" AS "cancelled"
    FROM "reservations" r JOIN "libraries" l USING ("library_id") JOIN "book_editions" e USING ("edition_id") JOIN "books" b USING ("book_id")
    WHERE r."reader_user_id" = $1 ORDER BY r."created_at"`,
  Fines: `SELECT l."name" AS "library", f."fine_type" AS "type", f."amount", f."outstanding_amount" AS "unpaid", f."status", f."created_at" AS "charged"
    FROM "fines" f JOIN "libraries" l USING ("library_id") WHERE f."reader_user_id" = $1 ORDER BY f."created_at"`,
  'Fine waiver requests': `SELECT "message", "status", "amount_waived" AS "waived", "decision_note" AS "answer", "created_at" AS "sent"
    FROM "fine_waiver_requests" WHERE "reader_user_id" = $1 ORDER BY "created_at"`,
  'Fine event credits': `SELECT v."name" AS "event", b."title", c."amount", c."created_at" AS "given"
    FROM "fine_event_credits" c JOIN "fine_events" v USING ("event_id") JOIN "books" b USING ("book_id") WHERE c."reader_user_id" = $1 ORDER BY c."created_at"`,
  Wallets: `SELECT l."name" AS "library", w."balance_cache" AS "balance", w."currency_code" AS "currency"
    FROM "wallets" w JOIN "libraries" l USING ("library_id") WHERE w."user_id" = $1`,
  'Wallet transactions': `SELECT t."transaction_type" AS "type", t."direction", t."amount", t."currency_code" AS "currency", t."notes", t."created_at" AS "date"
    FROM "wallet_transactions" t JOIN "wallets" w USING ("wallet_id") WHERE w."user_id" = $1 ORDER BY t."created_at"`,
  'Want to read': `SELECT b."title", i."created_at" AS "added" FROM "wishlist_items" i JOIN "books" b USING ("book_id") WHERE i."user_id" = $1 ORDER BY i."created_at"`,
  'Reading goals': `SELECT "year", "target" FROM "reading_goals" WHERE "user_id" = $1 ORDER BY "year"`,
  'Saved searches': `SELECT "keywords", "author", "genre", "alerts_on" AS "alerts", "created_at" AS "saved" FROM "saved_searches" WHERE "user_id" = $1 ORDER BY "created_at"`,
  'Reading history setting': `SELECT "keep_history" AS "kept" FROM "reading_preferences" WHERE "user_id" = $1`,
  'Message settings': `SELECT "due_date_reminders" AS "dueDateReminders", "wishlist_alerts" AS "wantToReadAlerts" FROM "notification_preferences" WHERE "user_id" = $1`,
  Reviews: `SELECT b."title" AS "book", r."rating", r."title", r."body", r."status", r."created_at" AS "written"
    FROM "reviews" r JOIN "books" b USING ("book_id") WHERE r."user_id" = $1 ORDER BY r."created_at"`,
  'Review comments': `SELECT "body", "created_at" AS "written" FROM "review_comments" WHERE "user_id" = $1 ORDER BY "created_at"`,
  'Review votes': `SELECT r."title" AS "review", v."vote_value" AS "vote", v."created_at" AS "date"
    FROM "review_votes" v JOIN "reviews" r USING ("review_id") WHERE v."user_id" = $1 ORDER BY v."created_at"`,
  Collections: `SELECT c."title", c."description", c."visibility", string_agg(b."title", '; ' ORDER BY i."position") AS "books", c."created_at" AS "made"
    FROM "collections" c LEFT JOIN "collection_books" i USING ("collection_id") LEFT JOIN "books" b USING ("book_id")
    WHERE c."creator_user_id" = $1 GROUP BY c."collection_id" ORDER BY c."created_at"`,
  Badges: `SELECT b."name", r."earned_at" AS "earned" FROM "reader_badges" r JOIN "badges" b USING ("badge_id") WHERE r."user_id" = $1`,
  'Book suggestions': `SELECT s."title", s."author", s."isbn", s."status", s."suggested_by_user_id" = $1 AS "suggestedByYou",
      CASE WHEN s."suggested_by_user_id" = $1 THEN s."reason" END AS "reason", v."created_at" AS "date"
    FROM "purchase_suggestion_votes" v JOIN "purchase_suggestions" s USING ("suggestion_id") WHERE v."user_id" = $1 ORDER BY v."created_at"`,
  'Notes staff keep about you': `SELECT l."name" AS "library", n."body" AS "note", n."created_at" AS "written"
    FROM "reader_notes" n JOIN "libraries" l USING ("library_id") WHERE n."reader_user_id" = $1 ORDER BY n."created_at"`,
  'Lost-and-found claims': `SELECT i."description" AS "item", c."message", c."status", c."created_at" AS "sent"
    FROM "found_item_claims" c JOIN "found_items" i USING ("item_id") WHERE c."claimant_user_id" = $1 ORDER BY c."created_at"`,
  'Messages to the library': `SELECT "body" AS "message", "status", "reply", "created_at" AS "sent"
    FROM "feedback_messages" WHERE "sender_user_id" = $1 ORDER BY "created_at"`,
  'Quotes and notes': `SELECT b."title" AS "book", n."kind", n."page", n."body" AS "text", n."created_at" AS "saved"
    FROM "book_notes" n JOIN "books" b USING ("book_id") WHERE n."user_id" = $1 ORDER BY n."created_at"`,
  'Books you offered': `SELECT "title", "author", "isbn", "condition", "message", "show_name" AS "nameShown", "status", "staff_note" AS "answer", "created_at" AS "offered"
    FROM "book_donations" WHERE "donor_user_id" = $1 ORDER BY "created_at"`,
  'Volunteer shifts': `SELECT s."title" AS "shift", s."starts_at" AS "starts", s."ends_at" AS "ends", u."status", u."attended"
    FROM "shift_signups" u JOIN "volunteer_shifts" s USING ("shift_id") WHERE u."user_id" = $1 ORDER BY s."starts_at"`,
  'Event sign-ups': `SELECT v."title" AS "event", v."starts_at" AS "starts", s."status", s."signed_up_at" AS "signedUp", s."attended_at" AS "attended"
    FROM "event_signups" s JOIN "events" v USING ("event_id") WHERE s."user_id" = $1 ORDER BY v."starts_at"`,
  'Reading challenges': `SELECT c."title" AS "challenge", e."completed_at" AS "completed", e."show_name" AS "nameOnLeaderboard"
    FROM "challenge_entries" e JOIN "challenges" c USING ("challenge_id") WHERE e."user_id" = $1 ORDER BY c."starts_on"`,
  'Public profile': `SELECT "visible" AS "public", "show_shelf" AS "showsBooksRead", "about" FROM "reader_public_profiles" WHERE "user_id" = $1`,
  'Readers you follow': `SELECT p."display_name" AS "name", f."created_at" AS "since"
    FROM "reader_follows" f JOIN "reader_profiles" p ON p."user_id" = f."followed_user_id" WHERE f."follower_user_id" = $1 ORDER BY f."created_at"`,
  Family: `SELECT CASE WHEN f."guardian_user_id" = $1 THEN 'You look after this card' ELSE 'Looks after your card' END AS "link", p."display_name" AS "name",
      f."adult_on" AS "until", f."consent_at" AS "consentGiven", f."max_loans" AS "maxLoans", f."children_only" AS "childrensBooksOnly"
    FROM "family_links" f
    JOIN "reader_profiles" p ON p."user_id" = CASE WHEN f."guardian_user_id" = $1 THEN f."child_user_id" ELSE f."guardian_user_id" END
    WHERE $1 IN (f."guardian_user_id", f."child_user_id") ORDER BY f."consent_at"`,
  Notifications: `SELECT "title", "body", "created_at" AS "sent", "read_at" AS "read" FROM "notifications" WHERE "user_id" = $1 ORDER BY "created_at"`,
  'Activity log': `SELECT "action", "entity_type" AS "on", "created_at" AS "date" FROM "system_audit_logs" WHERE "actor_user_id" = $1 ORDER BY "created_at"`,
};

/**
 * What deleting an account does to each column with a user id:
 * - removed: the row goes, or the id is taken out of it;
 * - kept: the id stays, for money records and for what staff did. It no longer leads to a person,
 *   because the account and profile behind it are emptied.
 */
export const USER_COLUMNS: Record<string, 'removed' | 'kept'> = {
  'book_donations.donor_user_id': 'removed',
  'book_notes.user_id': 'removed',
  'challenge_entries.user_id': 'removed',
  'collections.creator_user_id': 'removed',
  'event_signups.user_id': 'removed',
  'family_links.child_user_id': 'removed',
  'family_links.guardian_user_id': 'removed', // cards without a sign-in have to be dealt with first
  'feedback_messages.sender_user_id': 'removed',
  'fine_event_credits.reader_user_id': 'removed',
  'fine_waiver_requests.reader_user_id': 'removed',
  'found_item_claims.claimant_user_id': 'removed',
  'library_memberships.user_id': 'removed',
  'loans.reader_user_id': 'removed',
  'notification_preferences.user_id': 'removed',
  'notifications.user_id': 'removed',
  'purchase_suggestion_votes.user_id': 'removed',
  'reader_access_requests.user_id': 'removed',
  'reader_badges.user_id': 'removed',
  'reader_follows.follower_user_id': 'removed',
  'reader_follows.followed_user_id': 'removed',
  'reader_notes.reader_user_id': 'removed',
  'reader_public_profiles.user_id': 'removed',
  'reading_goals.user_id': 'removed',
  'reading_preferences.user_id': 'removed',
  'report_schedules.recipient_user_ids': 'removed',
  'reservations.reader_user_id': 'removed',
  'review_comments.user_id': 'removed',
  'review_votes.user_id': 'removed',
  'reviews.user_id': 'removed',
  'saved_searches.user_id': 'removed',
  'shift_signups.user_id': 'removed',
  'wishlist_items.user_id': 'removed',

  'fines.reader_user_id': 'kept',
  'wallets.user_id': 'kept',
  'reader_profiles.user_id': 'kept', // renamed "Deleted account", with nothing else in it
  'purchase_suggestions.suggested_by_user_id': 'kept', // others may have voted; the reason is removed
  'system_audit_logs.actor_user_id': 'kept',
  'blind_dates.created_by_user_id': 'kept',
  'book_donations.decided_by_user_id': 'kept',
  'challenges.created_by_user_id': 'kept',
  'copy_history.actor_user_id': 'kept',
  'copy_replacements.requested_by_user_id': 'kept',
  'copy_transfers.created_by_user_id': 'kept',
  'events.created_by_user_id': 'kept',
  'family_links.linked_by_user_id': 'kept',
  'fine_events.created_by_user_id': 'kept',
  'feedback_messages.replied_by_user_id': 'kept',
  'fine_waiver_requests.decided_by_user_id': 'kept',
  'floor_plan_versions.created_by_user_id': 'kept',
  'found_items.logged_by_user_id': 'kept',
  'kiosk_sessions.started_by_user_id': 'kept',
  'library_settings.updated_by_user_id': 'kept',
  'loans.checked_out_by_user_id': 'kept',
  'notices.created_by_user_id': 'kept',
  'overdue_broadcasts.sent_by_user_id': 'kept',
  'periodicals.created_by_user_id': 'kept',
  'purchase_suggestions.decided_by_user_id': 'kept',
  'reader_access_requests.reviewed_by_user_id': 'kept',
  'reader_notes.author_user_id': 'kept',
  'reference_dismissals.dismissed_by_user_id': 'kept',
  'report_schedules.created_by_user_id': 'kept',
  'stocktake_scans.scanned_by_user_id': 'kept',
  'stocktakes.started_by_user_id': 'kept',
  'volunteer_shifts.created_by_user_id': 'kept',
};

export const DELETED_NAME = 'Deleted account';

/** Runs in order in one transaction, after open holds are cancelled; $1 is the user id. */
export const FORGET_STATEMENTS: string[] = [
  // Counts and dates stay for the library's statistics.
  `UPDATE "loans" SET "reader_user_id" = NULL, "in_reader_history" = FALSE WHERE "reader_user_id" = $1`,
  // What was owed and paid stays, but not for which book.
  `UPDATE "wallet_transactions" SET "loan_id" = NULL WHERE "wallet_id" IN (SELECT "wallet_id" FROM "wallets" WHERE "user_id" = $1)`,
  `UPDATE "fines" SET "loan_id" = NULL WHERE "reader_user_id" = $1`,
  ...Object.entries(USER_COLUMNS)
    .filter(([column, fate]) => fate === 'removed' && !['loans.reader_user_id', 'report_schedules.recipient_user_ids'].includes(column))
    .map(([column]) => {
      const [table, name] = column.split('.');
      return `DELETE FROM "${table}" WHERE "${name}" = $1`;
    }),
  `UPDATE "purchase_suggestions" SET "reason" = NULL WHERE "suggested_by_user_id" = $1`,
  `DELETE FROM "purchase_suggestions" s WHERE s."suggested_by_user_id" = $1 AND s."status" = 'OPEN'
     AND NOT EXISTS (SELECT 1 FROM "purchase_suggestion_votes" v WHERE v."suggestion_id" = s."suggestion_id")`,
  `UPDATE "report_schedules" SET "recipient_user_ids" = array_remove("recipient_user_ids", $1::uuid) WHERE $1::uuid = ANY("recipient_user_ids")`,
  `DELETE FROM "report_schedules" WHERE cardinality("recipient_user_ids") = 0 AND "created_by_user_id" = $1`,
  `UPDATE "kiosk_sessions" SET "ended_at" = NOW() WHERE "started_by_user_id" = $1 AND "ended_at" IS NULL`,
  `UPDATE "reader_profiles" SET "display_name" = '${DELETED_NAME}', "phone" = NULL, "address" = NULL, "avatar_url" = NULL, "updated_at" = NOW()
     WHERE "user_id" = $1`,
];
