import { ForbiddenException, HttpException, HttpStatus, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcryptjs';
import { DataSource } from 'typeorm';
import { KioskCheckoutDto, KioskDto, KioskReaderDto, LibraryBrandingDto } from '@library/contracts';
import { KioskClaims, signKioskToken } from '../../common/auth/session-token';
import { AuditService } from '../audit/audit.service';
import { CirculationPolicyService } from '../circulation/circulation-policy.service';
import { LoansService } from '../circulation/loans.service';
import { loadBranding } from '../branding/branding';
import { normalizeCardNumber } from '../library-card/library-card.service';
import { TenantConnectionService } from '../tenant-connection/tenant-connection.service';

const MAX_WRONG_PINS = 5;
const LOCK_MINUTES = 15;

export interface KioskSession {
  kioskId: string;
  organizationId: string;
  libraryId: string;
  libraryName: string;
  timezone: string;
  branding: LibraryBrandingDto;
  /** Who turned kiosk mode on. Loans made here are recorded under them. */
  staffUserId: string;
}

/**
 * Self-checkout on a device a librarian has put in kiosk mode. Their session on it
 * is swapped for one that only KioskGuard accepts, so nothing else in the app opens there.
 */
@Injectable()
export class KioskService {
  constructor(
    private readonly controlPlane: DataSource,
    private readonly configService: ConfigService,
    private readonly tenantConnectionService: TenantConnectionService,
    private readonly policyService: CirculationPolicyService,
    private readonly loansService: LoansService,
    private readonly auditService: AuditService,
  ) {}

  /** Returns the token that replaces the librarian's own session on this device. */
  async start(organizationId: string, libraryId: string, userId: string, pin: string): Promise<string> {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    const [{ kiosk_id: kioskId }] = await tenantDs.query(
      `INSERT INTO "kiosk_sessions" ("library_id", "started_by_user_id", "pin_hash") VALUES ($1, $2, $3) RETURNING "kiosk_id"`,
      [libraryId, userId, await bcrypt.hash(pin, 10)],
    );
    await this.log(organizationId, libraryId, userId, 'KIOSK_STARTED', kioskId);
    return signKioskToken({ kioskId, organizationId }, this.configService.getOrThrow<string>('JWT_SECRET'));
  }

  /** Devices in kiosk mode now. */
  async list(organizationId: string, libraryId: string): Promise<KioskDto[]> {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    return tenantDs.query(
      `SELECT k."kiosk_id" AS "kioskId", p."display_name" AS "startedByName", k."started_at" AS "startedAt", k."last_used_at" AS "lastUsedAt"
       FROM "kiosk_sessions" k LEFT JOIN "reader_profiles" p ON p."user_id" = k."started_by_user_id"
       WHERE k."library_id" = $1 AND k."ended_at" IS NULL ORDER BY k."started_at" DESC`,
      [libraryId],
    );
  }

  /** Ends kiosk mode from another device, for a lost tablet or a forgotten PIN. */
  async end(organizationId: string, libraryId: string, userId: string, kioskId: string): Promise<void> {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    const [, ended] = await tenantDs.query(
      `UPDATE "kiosk_sessions" SET "ended_at" = NOW() WHERE "kiosk_id" = $1 AND "library_id" = $2 AND "ended_at" IS NULL`,
      [kioskId, libraryId],
    );
    if (!ended) throw new NotFoundException('That device is no longer in kiosk mode.');
    await this.log(organizationId, libraryId, userId, 'KIOSK_ENDED', kioskId);
  }

  /** Checked on every request, so ending a kiosk or removing a librarian takes effect at once. */
  async open({ kioskId, organizationId }: KioskClaims): Promise<KioskSession> {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    const [row] = await tenantDs.query(
      `SELECT k."library_id", k."started_by_user_id", l."name", l."timezone",
              EXISTS (SELECT 1 FROM "library_memberships" m
                      WHERE m."library_id" = k."library_id" AND m."user_id" = k."started_by_user_id"
                        AND m."role" = 'LIBRARIAN' AND m."status" = 'ACTIVE') AS "librarian"
       FROM "kiosk_sessions" k JOIN "libraries" l ON l."library_id" = k."library_id"
       WHERE k."kiosk_id" = $1 AND k."ended_at" IS NULL`,
      [kioskId],
    );
    const [member] = row
      ? await this.controlPlane.query(
          `SELECT m."role" FROM "org_memberships" m JOIN "users" u ON u."user_id" = m."user_id"
           WHERE m."organization_id" = $1 AND m."user_id" = $2 AND m."status" = 'ACTIVE' AND u."status" = 'ACTIVE'`,
          [organizationId, row.started_by_user_id],
        )
      : [];
    if (!member || (!['OWNER', 'ADMIN'].includes(member.role) && !row.librarian)) {
      throw new UnauthorizedException('Kiosk mode has ended on this device.');
    }
    const branding = await loadBranding(tenantDs, row.library_id);
    return {
      kioskId,
      organizationId,
      libraryId: row.library_id,
      libraryName: branding.displayName ?? row.name,
      branding,
      timezone: row.timezone,
      staffUserId: row.started_by_user_id,
    };
  }

  /** Ends kiosk mode with the PIN chosen at the start. The device is then signed out. */
  async exit(kiosk: KioskSession, pin: string): Promise<void> {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(kiosk.organizationId);
    // The refusal is thrown after the transaction, which has to keep the count of wrong tries.
    const refusal = await tenantDs.transaction(async (manager) => {
      const [row] = await manager.query(
        `SELECT "pin_hash", "failed_pins", CEIL(EXTRACT(EPOCH FROM "locked_until" - NOW()) / 60)::int AS "minutes"
         FROM "kiosk_sessions" WHERE "kiosk_id" = $1 FOR UPDATE`,
        [kiosk.kioskId],
      );
      if (row.minutes > 0) return `Too many wrong PINs. Try again in ${row.minutes} minute${row.minutes === 1 ? '' : 's'}.`;
      if (await bcrypt.compare(pin, row.pin_hash)) {
        await manager.query(`UPDATE "kiosk_sessions" SET "ended_at" = NOW() WHERE "kiosk_id" = $1`, [kiosk.kioskId]);
        return null;
      }
      const lock = row.failed_pins + 1 >= MAX_WRONG_PINS;
      await manager.query(
        `UPDATE "kiosk_sessions"
         SET "failed_pins" = $2, "locked_until" = CASE WHEN $3 THEN NOW() + make_interval(mins => ${LOCK_MINUTES}) END
         WHERE "kiosk_id" = $1`,
        [kiosk.kioskId, lock ? 0 : row.failed_pins + 1, lock],
      );
      return lock ? `Too many wrong PINs. Try again in ${LOCK_MINUTES} minutes.` : "That PIN isn't right.";
    });
    if (refusal) throw new HttpException(refusal, HttpStatus.FORBIDDEN);
    await this.log(kiosk.organizationId, kiosk.libraryId, kiosk.staffUserId, 'KIOSK_ENDED', kiosk.kioskId);
  }

  async reader(kiosk: KioskSession, cardNumber: string): Promise<KioskReaderDto> {
    return (await this.findReader(kiosk, cardNumber)).reader;
  }

  /** The same checkout as the desk's, for whoever holds the card. */
  async checkout(kiosk: KioskSession, cardNumber: string, barcode: string): Promise<KioskCheckoutDto> {
    const { userId, reader } = await this.findReader(kiosk, cardNumber);
    if (reader.blocked) throw new ForbiddenException(reader.blocked);
    const loan = await this.loansService.checkout(
      kiosk.organizationId,
      kiosk.libraryId,
      kiosk.staffUserId,
      { barcode, readerUserId: userId },
      { selfCheckout: true },
    );
    return { title: loan.bookTitle, barcode: loan.barcode, dueAt: loan.dueAt };
  }

  private async findReader(kiosk: KioskSession, rawCard: string): Promise<{ userId: string; reader: KioskReaderDto }> {
    const { organizationId, libraryId } = kiosk;
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    const [row] = await tenantDs.query(
      `SELECT m."user_id", m."status", p."display_name",
              (SELECT COUNT(*)::int FROM "loans" l
               WHERE l."library_id" = $1 AND l."reader_user_id" = m."user_id" AND l."status" IN ('ACTIVE', 'OVERDUE')) AS "loans",
              (SELECT COALESCE(SUM(f."outstanding_amount"), 0)::float FROM "fines" f
               WHERE f."library_id" = $1 AND f."reader_user_id" = m."user_id" AND f."status" IN ('UNPAID', 'PARTIALLY_PAID')) AS "owed"
       FROM "library_memberships" m LEFT JOIN "reader_profiles" p ON p."user_id" = m."user_id"
       WHERE m."library_id" = $1 AND m."card_number" = $2`,
      [libraryId, normalizeCardNumber(rawCard)],
    );
    if (!row) throw new NotFoundException("That card isn't from this library. Try again, or ask at the desk.");
    await tenantDs.query(`UPDATE "kiosk_sessions" SET "last_used_at" = NOW() WHERE "kiosk_id" = $1`, [kiosk.kioskId]);

    const policy = await this.policyService.forReader(tenantDs.manager, libraryId, row.user_id);
    const blocked =
      row.status !== 'ACTIVE'
        ? "This card can't be used at the moment. Please ask at the desk."
        : policy.plan?.ended
          ? 'Your membership plan has ended. Renew it online, or ask at the desk.'
        : row.owed > policy.renewalFineLimit
          ? 'There are fines to settle before you can borrow. Please ask at the desk.'
          : row.loans >= policy.maxActiveLoans
            ? `You have ${row.loans} books out, the most you can borrow. Return one to take another.`
            : null;
    return {
      userId: row.user_id,
      reader: {
        firstName: row.display_name?.trim().split(/\s+/)[0] ?? '',
        loansOut: row.loans,
        loanLimit: policy.maxActiveLoans,
        blocked,
      },
    };
  }

  private log(organizationId: string, libraryId: string, actorUserId: string, action: string, kioskId: string) {
    return this.auditService.log(organizationId, { libraryId, actorUserId, action, entityType: 'KIOSK', entityId: kioskId });
  }
}
