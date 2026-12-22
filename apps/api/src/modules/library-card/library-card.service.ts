import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  LibraryCardDto,
  LibraryCardLookupDto,
  LoanStatus,
  ReservationStatus,
} from '@library/contracts';
import { realEmail } from '../../common/placeholder-email';
import { UserEntity } from '../../database/control-plane/entities/user.entity';
import { TenantConnectionService } from '../tenant-connection/tenant-connection.service';
import { DEFAULT_POLICY } from '../circulation/circulation-policy.service';
import { loadBranding } from '../branding/branding';
import { withMemberPlan } from '../circulation/member-plan';
import { LoansService } from '../circulation/loans.service';
import { ReservationsService } from '../circulation/reservations.service';
import { WalletService } from '../wallet/wallet.service';
import { FinesService } from '../fines/fines.service';
import { AuditService } from '../audit/audit.service';

/** Crockford base32 as used by generate_library_card_number(): no I, L, O or U. */
const CARD_CHARS = /^[0-9A-HJKMNP-TV-Z]{10}$/;
/** Numbers a library brought with it when it imported its members. */
const OWN_NUMBER = /^(?=.*\d)[A-Z0-9][A-Z0-9-]{3,19}$/;

/**
 * Normalizes what a scanner or a person typed into the stored "XXXXX-XXXXX"
 * form, or returns null if it can't be a card number. Accepts lower case,
 * spaces and dashes, and reads the look-alikes O→0 and I/L→1. Anything else
 * that looks like a number on a library's own older cards is kept as it is.
 */
export function normalizeCardNumber(raw: string): string | null {
  const compact = raw
    .toUpperCase()
    .replace(/[\s-]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1');
  if (!CARD_CHARS.test(compact)) {
    const own = raw.toUpperCase().replace(/\s/g, '');
    return OWN_NUMBER.test(own) ? own : null;
  }
  return `${compact.slice(0, 5)}-${compact.slice(5)}`;
}

const ACTIVE_LOAN = new Set<string>([LoanStatus.ACTIVE, LoanStatus.OVERDUE]);
const ACTIVE_HOLD = new Set<string>([
  ReservationStatus.WAITLISTED,
  ReservationStatus.ALLOCATED,
  ReservationStatus.READY_FOR_PICKUP,
]);

@Injectable()
export class LibraryCardService {
  constructor(
    private readonly tenantConnectionService: TenantConnectionService,
    private readonly loansService: LoansService,
    private readonly reservationsService: ReservationsService,
    private readonly walletService: WalletService,
    private readonly finesService: FinesService,
    private readonly auditService: AuditService,
    @InjectRepository(UserEntity)
    private readonly userRepo: Repository<UserEntity>,
  ) {}

  private async findCard(organizationId: string, libraryId: string, where: string, value: string) {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    const [row] = await tenantDs.query(
      `SELECT m."user_id", m."role", m."status", m."joined_at", m."card_number", m."card_issued_at",
              l."library_id", l."name" AS "library_name", p."display_name"
         FROM "library_memberships" m
         JOIN "libraries" l ON l."library_id" = m."library_id"
         LEFT JOIN "reader_profiles" p ON p."user_id" = m."user_id"
        WHERE m."library_id" = $1 AND ${where} = $2`,
      [libraryId, value],
    );
    return (row && { ...row, branding: await loadBranding(tenantDs, libraryId) }) as Record<string, any> | undefined;
  }

  private toCard(row: Record<string, any>, holderName: string): LibraryCardDto {
    return {
      cardNumber: row.card_number,
      issuedAt: new Date(row.card_issued_at).toISOString(),
      libraryId: row.library_id,
      libraryName: row.branding.displayName ?? row.library_name,
      holderName,
      role: row.role,
      status: row.status,
      memberSince: new Date(row.joined_at).toISOString(),
      branding: row.branding,
    };
  }

  private async holderName(row: Record<string, any>): Promise<string> {
    if (row.display_name) return row.display_name;
    const user = await this.userRepo.findOne({ where: { user_id: row.user_id } });
    return user?.display_name || realEmail(user?.email) || 'Library member';
  }

  /** The caller's card for this library. Org owners/admins without a membership here have none. */
  async getMyCard(organizationId: string, libraryId: string, userId: string): Promise<LibraryCardDto> {
    const row = await this.findCard(organizationId, libraryId, 'm."user_id"', userId);
    if (!row) throw new NotFoundException('You have no library card for this library (you are not a member of it).');
    return this.toCard(row, await this.holderName(row));
  }

  /** Issues a new number (e.g. after a lost card). The old number stops working immediately. */
  async reissueMyCard(organizationId: string, libraryId: string, userId: string): Promise<LibraryCardDto> {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    const before = await this.findCard(organizationId, libraryId, 'm."user_id"', userId);
    if (!before) throw new NotFoundException('You have no library card for this library (you are not a member of it).');
    await tenantDs.query(
      `UPDATE "library_memberships"
          SET "card_number" = generate_library_card_number(), "card_issued_at" = NOW()
        WHERE "library_id" = $1 AND "user_id" = $2`,
      [libraryId, userId],
    );
    const after = (await this.findCard(organizationId, libraryId, 'm."user_id"', userId))!;
    await this.auditService.log(organizationId, {
      libraryId,
      actorUserId: userId,
      action: 'LIBRARY_CARD_REISSUED',
      entityType: 'LIBRARY_MEMBERSHIP',
      entityId: userId,
      oldValue: { cardNumber: before.card_number },
      newValue: { cardNumber: after.card_number },
    });
    return this.toCard(after, await this.holderName(after));
  }

  /** Staff lookup at the desk: the card holder plus their current loans, holds, wallet and fines in this library. */
  async lookup(
    organizationId: string,
    libraryId: string,
    rawCardNumber: string,
    { showEmail = true } = {},
  ): Promise<LibraryCardLookupDto> {
    const cardNumber = normalizeCardNumber(rawCardNumber);
    // Same answer for "malformed" and "unknown", so lookups reveal nothing about other libraries.
    const notFound = new NotFoundException('No member of this library has that card number.');
    if (!cardNumber) throw notFound;
    const row = await this.findCard(organizationId, libraryId, 'm."card_number"', cardNumber);
    if (!row) throw notFound;

    const userId: string = row.user_id;
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    const [user, loans, holds, wallet, fines, { plan }] = await Promise.all([
      this.userRepo.findOne({ where: { user_id: userId } }),
      this.loansService.getLoans(organizationId, libraryId, { readerUserId: userId, limit: 100, offset: 0 }),
      this.reservationsService.getReservations(organizationId, libraryId, { readerUserId: userId, limit: 100, offset: 0 }),
      this.walletService.getWallet(organizationId, libraryId, userId),
      this.finesService.getFines(organizationId, libraryId, { readerUserId: userId, limit: 1, offset: 0 }),
      withMemberPlan(db, DEFAULT_POLICY, libraryId, userId),
    ]);

    return {
      cardNumber: row.card_number,
      userId,
      holderName: row.display_name || user?.display_name || (showEmail && realEmail(user?.email)) || 'Library member',
      email: (showEmail && realEmail(user?.email)) || null,
      role: row.role,
      status: row.status,
      memberSince: new Date(row.joined_at).toISOString(),
      activeLoans: loans.items.filter((l) => ACTIVE_LOAN.has(l.status)),
      activeReservations: holds.items.filter((r) => ACTIVE_HOLD.has(r.status)),
      wallet: { balance: wallet.balance, currencyCode: wallet.currencyCode },
      plan,
      outstandingFines: fines.totalOutstanding,
    };
  }
}
