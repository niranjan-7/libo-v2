# Library Platform — Security & Tenant Isolation Plan

## 1. Authentication Architecture

### 1.1 Credential & Session Management
- **Password Security:** Passwords are hashed with bcrypt.
- **Sessions:** A signed token in an `HttpOnly`, `SameSite=Lax` cookie, `Secure` in production. It names a session kept in the central database, so signing out a device or changing the password ends it at once.
- **Two-step sign-in:** With an authenticator app; required for owners and admins in production. Its secrets are encrypted with `TWO_FACTOR_KEY`.
- **Forged requests:** Anything but reading needs the header `X-Requested-With`, which other websites can't send.
- **Client Storage Rule:** Never store JWT tokens, tenant database passwords, or administrative secrets in browser `localStorage` or `sessionStorage`.

---

## 2. Multi-Tenant Isolation Guarantees

```
Client Request -> [JwtAuthGuard] -> [TenantResolverMiddleware] -> [TenantConnectionPool]
                        |                       |                             |
                Validates User       Resolves Org & DB Key         Injects Tenant DataSource
```

### 2.1 The Two-Tier Database Boundary
1. **No Direct Client Specification:** The client is never allowed to specify database names, ports, or raw database connection strings.
2. **Strict Verification Chain:**
   - Client specifies target organization via route param `/api/v1/organizations/:orgId/...`.
   - The backend looks up the organization in the Control Plane database and verifies that the authenticated `user_id` has an active entry in `org_memberships`.
   - Only after membership and status (`ACTIVE`) are verified does the backend look up the database credentials from `tenant_database_registry`.
   - The backend dynamically selects or boots the isolated `DataSource` for that organization.
3. **Cross-Tenant Leakage Prevention:**
   - Every tenant query runs against that organization's dedicated PostgreSQL database.
   - Even in the event of an application SQL error, it can't read or join data from another organization, because a connection only sees the database it is for.
4. **The Database Login:** It can create databases but isn't an administrator of the server, and the API refuses to start in production with a published password.

---

## 3. Two-Tier Authorization Model (RBAC)

### 3.1 Organization-Level Roles (Control Plane)
- **`OWNER`:** Organization creator. Can do everything an admin can, and appoint admins. Can hand the organization over to another member, who has to accept.
- **`ADMIN`:** Organization-level administrator. Can configure organization-wide settings, manage staff, invite users, view organization-wide audit logs, and moderate social content.
- **`MEMBER`:** Standard organization member without administrative powers.

### 3.2 Library-Level Roles (Tenant Database)
- **`READER`:** Library patron at a specific branch. Can search catalog, reserve editions, borrow books, view availability on the floor plan, maintain their independent branch wallet, write reviews, and curate collections.
- **`LIBRARIAN`:** Staff member at a specific branch. Operates the circulation desk (checkout, returns), handles reservation hold fulfillment, scans barcodes, manages physical copy locations, and drafts floor plans.
- **Custom roles:** An admin can build a role from single permissions, such as only taking returns.

### 3.3 NestJS Security Guards
- **`JwtAuthGuard`:** Validates central JWT signature, expiration, and user account status.
- **`OrgRoleGuard`:** Enforces organization-level permissions (`@RequireOrgRole('OWNER', 'ADMIN')`).
- **`LibraryAccessGuard`:** Checks membership of the branch and, for staff, the permission a route needs.

---

## 4. Concurrency & Transaction Security

1. **Physical Copy Locking:** Checkout, returns, and reservation allocation employ row-level locking (`SELECT ... FOR UPDATE`) on `book_copies` inside atomic transactions.
2. **Immutable Append-Only Ledger:** Financial transactions in `wallet_transactions` are append-only. Rows are never updated or deleted. Corrections are made via offsetting adjustment entries.
3. **Idempotency Keys:** All wallet transactions, fine charges, and delivery jobs enforce a unique `idempotency_key` constraint to protect against double-charging on network retries.
