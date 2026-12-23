# Known Limitations & Architectural Trade-offs

This document provides transparent disclosure of current system boundaries, approved design trade-offs, and intentionally scoped boundaries for Release 1.0.

---

## 1. Simulated Financial Transactions (No Real PSP Integration)

- **Behavior:** The wallet balance is backed by an append-only transaction ledger (`wallet_transactions`), supporting debit, credit, fine payments, and waivers with strict idempotency keys.
- **Limitation:** Top-ups are simulated. There is no live payment service provider (PSP) integration (e.g. Stripe, Razorpay, or Adyen). Real payment webhooks and external settlement flows are intentionally out of scope for this release.
- **Production Path:** In a future release, replace `POST /wallet/topup` with a payment intent flow that creates a pending ledger record and fulfills it via verified webhook signatures.

---

## 2. Three-Library Limit Per Organization

- **Behavior:** Organizations are strictly limited to a maximum of 3 branch libraries.
- **Implementation:** Enforced race-safely via PostgreSQL advisory transaction locks (`SELECT pg_advisory_xact_lock(hashtext('org_lib_limit_' || $1))`) before verifying `COUNT(*) < 3` and inserting.
- **Limitation:** Expanding beyond 3 libraries requires altering subscription tier validation and advisory lock thresholds.

---

## 3. Floor-Plan Wayfinding & Navigation

- **Behavior:** The floor-plan editor supports spatial element placement (RACK, WALL, DOOR, DESK), versioning (draft/published/restore), coordinate/rotation persistence, and linking spatial racks to logical inventory locations.
- **Limitation:** Shortest-path Dijkstra/A* pathfinding navigation between user position and target shelf is explicitly excluded from this release. Readers inspect shelf contents by clicking physical racks on the map.

---

## 4. Application-Level Central User ID Integrity

- **Behavior:** PostgreSQL does not support cross-database foreign key constraints. User identities live in `control_plane_db.users`, while library memberships and reader profiles live in `tenant_*.reader_profiles`.
- **Limitation:** Foreign keys between `tenant_*.reader_profiles.user_id` and `control_plane_db.users.user_id` cannot be enforced at the database level.
- **Safeguard:** Handled via application-level validation in `OrganizationsService` and `AuthService`, ensuring user presence before creating tenant memberships and reader profiles.

---

## 5. Notification Transports

- **Behavior:** Notifications support in-app inbox delivery records, unread counters, notification types (`RESERVATION_READY`, `RESERVATION_EXPIRED`, `LOAN_DUE_SOON`, `OVERDUE_FINE`), delivery attempts, and retry tracking.
- **Email:** Sent through any provider's SMTP server once `SMTP_HOST` and `EMAIL_FROM` are set (see `.env.example`). Until then emails are only written to the server log, and scheduled reports wait.
- **Limitation:** SMS and WebPush are not included.

---

## 6. Single Cluster vs. Multi-Region Sharding

- **Behavior:** Currently, `TenantDatabaseRegistryService` provisions tenant databases on the cluster defined by `TENANT_DB_HOST`.
- **Limitation:** While the registry schema supports individual `host` and `port` fields per tenant, the provisioning service currently assigns them to the primary configured database host rather than dynamically balancing across heterogeneous multi-cloud database instances.

---

## 7. Branch Transfers

- **Behavior:** A transfer moves a copy for good: it belongs to the receiving branch from the moment they receive it.
- **Limitation:** There is no loan between branches that returns the copy by itself. To give it back, send it back.

---

## 8. Self-Checkout Kiosk

- **Behavior:** Starting kiosk mode replaces the librarian's session in that browser with one that can only check books out. The PIN ends kiosk mode and signs the device out; it does not bring the librarian's session back. A kiosk stops working after 90 days, or when the person who started it is no longer staff of the branch.
- **Limitation:** The kiosk only locks the web app. Keeping readers out of the rest of the device needs the browser's or the operating system's own kiosk mode.
- **Limitation:** A library card is all a reader needs at a kiosk; there is no second check such as a PIN for the reader.

---

## 9. Accounts and Personal Data

- **Behavior:** Two-step sign-in is required for owners and admins when `NODE_ENV` is `production`; `STAFF_TWO_FACTOR_REQUIRED` overrides that. Someone who lost both their app and their recovery codes needs the server's operator: `npm run two-factor:reset -w apps/api -- person@example.com`.
- **Behavior:** Deleting an account removes the person's name, email, lists, reviews and messages. Money records and logs of staff actions keep an id that no longer leads to anyone.
- **Behavior:** An organization has one owner. They hand it over in the Organization Hub, and the other member has 7 days to accept under My Account. The old owner becomes an admin. If the owner can't be reached any more, the server's operator runs `npm run owner:change -w apps/api -- city-library person@example.com`.
- **Limitation:** An owner can't delete their account before handing the organization over, and an organization can't be deleted in the app.
- **Behavior:** A forgotten password is replaced through an emailed link that works once, for an hour, and points to the address in `CORS_ORIGIN`. An account has at most three working links at a time. Two-step sign-in stays on.
- **Limitation:** Until email is set up (`SMTP_HOST`, `EMAIL_FROM`), the screen sends people to the staff, who have to ask the server's operator. After making sure who is asking, the operator runs `npm run password:reset -w apps/api -- person@example.com`, which prints a link to pass on.
- **Limitation:** If the email server refuses a password link or is down, the person isn't told, because that would reveal that the address has an account. The server log says so. The same command helps there.
- **Limitation:** If the database of an organization the person isn't a member of can't be reached, downloading or deleting carries on without it, and the server log says so. A request to join that organization would then be left behind.
- **Limitation:** Copies of the databases, such as backups, still hold deleted accounts until they are discarded.
- **Limitation:** The privacy page describes what the software does. Before real use, each library should have it checked against the law that applies to it, and add its own contact details.

---

## 10. Desk and Library Admin

- **Behavior:** A custom role adds permissions to a reader in one library. It never makes them staff: settings, notices, kiosks, lost-and-found and the suggestion box stay with librarians, owners and admins. Every library route and who may use it is listed in `apps/api/test/helpers/route-access.ts`, and a test fails when a route is missing from it.
- **Behavior:** A membership plan can charge a share of the usual late fine, set with the other fine rules. It applies from the day it is set, to books borrowed on that plan. Leaving or changing the plan doesn't change what books already out are charged.
- **Behavior:** Someone with the fines permission can waive other people's fines, which librarians can't. They can't waive their own.
- **Behavior:** Imported members can borrow at once with their card. They choose a password with a link that works once and for 30 days; staff can make a new one.
- **Behavior:** A plan given by staff doesn't take its fee from the reader's wallet. Only a plan the reader picks does.
- **Limitation:** Plans don't renew by themselves.
- **Limitation:** Nobody can answer an anonymous message, because the library doesn't store who sent it.
- **Limitation:** Staff notes about a reader are personal data, so they are part of the file the reader can download.

---

## 11. Events, Challenges, Profiles and Families

- **Behavior:** Each session of a repeating event is planned when the event is made, 52 at most. Sessions on days the library is closed are left out. A longer run needs a new event.
- **Behavior:** Lowering the number of places never takes a place away from someone who has one.
- **Behavior:** Challenges count books returned to that library while the reader keeps a reading history, each title once. Turning the history off or clearing it takes those books out of the count; a badge already earned stays.
- **Behavior:** Of a public profile, others see the name, reviews and badges, and books read only if the reader shows them. Only members of the same library can see it. Followers can't be removed one by one: making the profile private hides everything from all of them.
- **Behavior:** A child's card made by a parent has no email address or sign-in. Messages about it go to the parent, whose own message settings apply to due-date reminders.
- **Behavior:** A parent's limits hold at the desk and the kiosk, and staff can't override them. "Children's books only" goes by what staff chose on the book's page, or else by category names such as "Children" or "Juvenile fiction". A book with neither counts as not for children.
- **Behavior:** The parent's access ends the day the child turns 18. Someone who had no sign-in of their own gets one at the desk.
- **Limitation:** A parent's consent is a declaration. Nobody checks who the parent is or whether the date of birth is right. India's Digital Personal Data Protection Act asks for consent that can be verified, so a library should decide how it does that, for example by adding children only at the desk.
- **Limitation:** A child has one parent account. A second parent can't see the card.
- **Limitation:** A parent can add up to eight children without staff approving it. Each addition is in the audit log.

---

## 12. Search and Discovery

- **Behavior:** Every word typed has to match, as the start of a word or as another form of an English word ("story" finds "stories"). Accents don't matter. The middle of a word no longer matches: "ight" doesn't find "Midnight". Saved-search alerts match the same way.
- **Behavior:** The database keeps the words of each book up to date by itself (table `book_search`). It uses the PostgreSQL extensions `pg_trgm` and `unaccent`, which come with PostgreSQL. A hosted database may ask you to allow them before `migration:tenant:run`.
- **Limitation:** Word forms are known for English only. In other languages, type the start of the word.
- **Limitation:** Very short typos, such as "wier" for "Weir", are too different for "Did you mean".
- **Behavior:** A reader who has a copy sent from another branch gets a hold at their own branch, and the other branch is asked for its copy. Its staff decide whether to send it. Collecting at the other branch needs a membership there.

---

## 13. More Lending and Engagement

- **Behavior:** A copy that is read in the library only can't be lent or reserved by anyone, staff included, until that is changed. The list of suggested copies is worked out each time it is opened, rather than once a week.
- **Limitation:** Page counts come from Open Library when a book is imported by ISBN. Books added before have none, so they don't count as short and can't be the longest book of a year.
- **Behavior:** A magazine is a book in the catalog and each issue an edition. The next issue is expected a fixed time after the last; a double issue or a changed rhythm means editing the date.
- **Behavior:** Issues past their time are withdrawn by a daily job. One that is out or reserved waits until it is back.
- **Behavior:** A shelf's label holds the address of the site it was printed from. If the site moves, print the labels again. Whoever scans it has to be signed in as a member.
- **Behavior:** Quotes and notes are private in the app. Someone with access to the database itself could still read them.
- **Behavior:** Seats start at zero every day and aren't shown after closing time or on closed days.
- **Behavior:** Readers who switched off due-date reminders get a message about overdue books in the app, but not by email.
- **Behavior:** Asking for a blind date happens at the desk, by its number. It can't be reserved, because a hold would show the title. Anyone else's hold on the same edition can still take the copy.
- **Limitation:** A volunteer certificate is printed from the browser and isn't signed or numbered.
- **Behavior:** A year in books appears in December and changes until the year is over.

---

## 14. Trends, Receipts, Shortcuts and Accessibility

- **Behavior:** Trends are counted at most once an hour for each library and kept in memory, so they are counted again after a restart and by each server process.
- **Behavior:** The busiest hours cover the last 90 days; everything else covers twelve months. Fines collected leaves out what was waived.
- **Behavior:** Receipts are printed by the browser, which may show its own print window even when the library chose "Always". Printing without one needs the browser's kiosk printing mode.
- **Behavior:** Books lent to or returned by one reader within 15 minutes share a receipt until it is printed. When the library chose "Always", each book prints by itself.
- **Behavior:** A receipt names no reader and no card number, because it is easily left behind.
- **Behavior:** Shortcuts, tips, the tour and light or dark are saved per person. Accent colour, density and text size stay on the device.
- **Limitation:** Automated checks (axe, WCAG 2.1 A and AA) run over the main screens in light and dark. They find only part of what the standard asks for, and they don't open every dialog. No test with a screen reader has been done.
- **Limitation:** A library that picks a very light brand colour can end up with text that is hard to read in light mode.

---

## 15. Hosting

- **Behavior:** A backup is made while people work. Each database in it is consistent by itself, but they are saved one after another, a few seconds or minutes apart.
- **Behavior:** Restoring one organization doesn't bring back accounts deleted since the backup. What was theirs shows without a name.
- **Limitation:** Backups aren't scheduled, encrypted or cleaned up by the app. The runbook shows how to do that around it.
- **Limitation:** There is no way back to an older version other than restoring a backup.
- **Limitation:** Outside `localhost`, signing in needs HTTPS, which the Docker installation leaves to a proxy of your own.
