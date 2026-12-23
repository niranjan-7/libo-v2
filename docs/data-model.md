# Data model

The migrations are the source of truth. This page says what is where, and the rules that hold across tables.

- Central database: [`database/control-plane/migrations`](../apps/api/src/database/control-plane/migrations)
- Each organization's database: [`database/tenant/migrations`](../apps/api/src/database/tenant/migrations)

## The central database

| Subject | Tables |
| :--- | :--- |
| People | `users`, `user_sessions`, `user_two_factor`, `password_resets`, `user_preferences` |
| Organizations | `organizations`, `org_memberships`, `org_invitations`, `ownership_offers`, `libraries_directory` |
| Where each one's database is | `tenant_database_registry` |
| Records | `control_plane_audit_logs`, `error_events` |

## An organization's database

| Subject | Tables |
| :--- | :--- |
| Libraries and people | `libraries`, `library_memberships`, `library_settings`, `reader_profiles`, `reader_access_requests`, `membership_plans`, `custom_roles`, `family_links`, `reader_notes` |
| Books | `books`, `authors`, `book_authors`, `publishers`, `categories`, `book_categories`, `book_editions`, `book_search` |
| Copies and places | `book_copies`, `copy_history`, `copy_photos`, `copy_replacements`, `copy_transfers`, `stocktakes`, `stocktake_scans`, `reference_dismissals`, `locations`, `library_floors`, `floor_plan_versions`, `spatial_layouts` |
| Magazines | `periodicals`, `periodical_issues` |
| Lending | `loans`, `reservations`, `kiosk_sessions`, `overdue_broadcasts` |
| Money | `wallets`, `wallet_transactions`, `fines`, `fine_waiver_requests`, `fine_events`, `fine_event_credits` |
| Reading | `wishlist_items`, `reading_preferences`, `reading_goals`, `saved_searches`, `book_notes` |
| Community | `reviews`, `review_votes`, `review_comments`, `collections`, `collection_books`, `badges`, `reader_badges`, `reader_public_profiles`, `reader_follows`, `challenges`, `challenge_entries`, `events`, `event_signups`, `blind_dates` |
| Readers and the library | `purchase_suggestions`, `purchase_suggestion_votes`, `book_donations`, `volunteer_shifts`, `shift_signups`, `found_items`, `found_item_claims`, `feedback_messages`, `notices`, `seat_counts` |
| Messages and records | `notifications`, `notification_deliveries`, `notification_preferences`, `report_schedules`, `system_audit_logs` |

## Rules

- **People are only in the central database.** Other tables hold their id, without a foreign key, since that can't cross
  databases. [`personal-data.ts`](../apps/api/src/modules/account/personal-data.ts) lists every such column and says what
  happens to it when someone deletes their account.
- **Books belong to the organization, copies to a branch.** Loans, holds, fines, wallets and settings have a `library_id`.
- **An organization has at most three libraries.** A trigger checks it.
- **A copy is locked** (`FOR UPDATE`) while it is lent, returned or set aside.
- **Wallet transactions are never changed.** A correction is another transaction. A key on each stops one from being booked twice.
- **Times are stored with their zone.** What day it is depends on the library's own time zone.
