import {
  Injectable,
  Logger,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
  ConflictException,
} from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { randomUUID } from 'crypto';
import { TenantConnectionService } from '../tenant-connection/tenant-connection.service';
import { NotificationsService } from '../notifications/notifications.service';
import { AuditService } from '../audit/audit.service';
import { findUndoable } from '../audit/undo-window';
import { WalletService } from '../wallet/wallet.service';
import { loadLibraryCalendar } from '../opening-hours/library-calendar';
import { DEFAULT_POLICY as CIRCULATION_DEFAULTS } from '../circulation/circulation-policy.service';
import { gotWorse } from '../copy-care/copy-history';
import { startAmnesties } from './fine-events';
import { loadAmnesties, loadFineRules, OverdueDay, overdueCharges } from './fine-rules';
import {
  CopyCondition,
  FineDto,
  FineType,
  FineStatus,
  GenerateOverdueFinesResponse,
  WaiveFinesResponse,
} from '@library/contracts';
import {
  FinesQueryDto,
  CreateManualFineDto,
  PayFineDto,
  WaiveFineDto,
  WaiveFinesDto,
} from './dto/fines.dto';

const DEFAULT_DAMAGE_FEE = CIRCULATION_DEFAULTS.damageFee;
const DEFAULT_POLICY = {
  dailyOverdueFineRate: 10.0,
  currencyCode: 'INR',
};

@Injectable()
export class FinesService {
  private readonly logger = new Logger(FinesService.name);

  constructor(
    private readonly tenantConnectionService: TenantConnectionService,
    private readonly notificationsService: NotificationsService,
    private readonly auditService: AuditService,
    private readonly walletService: WalletService,
  ) {}

  private extractRow<T = any>(result: any): T {
    if (!result) return {} as T;
    if (Array.isArray(result)) {
      if (Array.isArray(result[0])) {
        return (result[0][0] || {}) as T;
      }
      return (result[0] || {}) as T;
    }
    return result as T;
  }

  private async getCirculationPolicy(manager: EntityManager, libraryId: string) {
    const rows = await manager.query(
      `SELECT "value" FROM "library_settings" WHERE "library_id" = $1 AND "setting_key" = 'circulation_policy'`,
      [libraryId],
    );

    if (rows.length === 0 || !rows[0].value) {
      return { ...DEFAULT_POLICY };
    }

    const val = typeof rows[0].value === 'string' ? JSON.parse(rows[0].value) : rows[0].value;
    return {
      dailyOverdueFineRate: Number(val.dailyOverdueFineRate ?? DEFAULT_POLICY.dailyOverdueFineRate),
      currencyCode: String(val.currencyCode ?? DEFAULT_POLICY.currencyCode),
    };
  }

  /**
   * Queries library fines with filters for readers or circulation desk staff.
   */
  async getFines(
    organizationId: string,
    libraryId: string,
    query: FinesQueryDto,
  ): Promise<{ items: FineDto[]; total: number; totalOutstanding: number }> {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    const { readerUserId, status, loanId, limit = 50, offset = 0 } = query;

    const where = [`f.library_id = $1`];
    const params: any[] = [libraryId];
    let pIdx = 2;

    if (readerUserId) {
      where.push(`f.reader_user_id = $${pIdx}`);
      params.push(readerUserId);
      pIdx++;
    }

    if (status) {
      where.push(`f.status = $${pIdx}`);
      params.push(status);
      pIdx++;
    }

    if (loanId) {
      where.push(`f.loan_id = $${pIdx}`);
      params.push(loanId);
      pIdx++;
    }

    if (query.fineType) {
      where.push(`f.fine_type = $${pIdx}`);
      params.push(query.fineType);
      pIdx++;
    }

    const baseSql = `
      FROM "fines" f
      LEFT JOIN "loans" l ON l.loan_id = f.loan_id
      LEFT JOIN "book_copies" c ON c.copy_id = l.copy_id
      LEFT JOIN "book_editions" e ON e.edition_id = c.edition_id
      LEFT JOIN "books" b ON b.book_id = e.book_id
      LEFT JOIN "reader_profiles" rp ON rp.user_id = f.reader_user_id
      WHERE ${where.join(' AND ')}
    `;

    const countRes = await tenantDs.query(
      `SELECT
        COUNT(*) as total,
        COALESCE(SUM(f.outstanding_amount), 0) as "totalOutstanding"
       ${baseSql}`,
      params,
    );

    const total = parseInt(countRes[0]?.total || '0', 10);
    const totalOutstanding = parseFloat(countRes[0]?.totalOutstanding || '0');

    const selectSql = `
      SELECT
        f.*,
        b.title as "bookTitle",
        c.barcode,
        e.edition_label as "editionLabel",
        rp.display_name as "readerName"
      ${baseSql}
      ORDER BY (f.status = 'UNPAID') DESC, f.created_at DESC
      LIMIT $${pIdx} OFFSET $${pIdx + 1}
    `;

    const rows = await tenantDs.query(selectSql, [...params, limit, offset]);

    const items: FineDto[] = rows.map((r: any) => ({
      fineId: r.fine_id,
      libraryId: r.library_id,
      readerUserId: r.reader_user_id,
      readerName: r.readerName || undefined,
      loanId: r.loan_id,
      bookTitle: r.bookTitle || undefined,
      barcode: r.barcode || undefined,
      fineType: r.fine_type as FineType,
      fineDate: r.fine_date ?? null, // 'YYYY-MM-DD' (see pg-date-parser)
      amount: parseFloat(r.amount),
      outstandingAmount: parseFloat(r.outstanding_amount),
      status: r.status as FineStatus,
      createdAt: new Date(r.created_at).toISOString(),
      updatedAt: new Date(r.updated_at).toISOString(),
    }));

    return { items, total, totalOutstanding };
  }

  /**
   * Creates a manual fine liability (e.g. Damage fee, Lost copy charge, Manual adjustment).
   */
  async createManualFine(
    organizationId: string,
    libraryId: string,
    staffUserId: string,
    dto: CreateManualFineDto,
  ): Promise<FineDto> {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);

    return tenantDs.transaction((manager) => this.assess(manager, organizationId, libraryId, staffUserId, dto));
  }

  /** The library's set fee, once, for a book that was recorded as worse when it came back. */
  async chargeDamageFee(organizationId: string, libraryId: string, staffUserId: string, loanId: string): Promise<FineDto> {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    return tenantDs.transaction(async (manager) => {
      const [loan] = await manager.query(`SELECT * FROM "loans" WHERE "loan_id" = $1 AND "library_id" = $2 FOR UPDATE`, [
        loanId,
        libraryId,
      ]);
      if (!loan?.reader_user_id) throw new NotFoundException('Loan not found');
      const entries: { from: CopyCondition; to: CopyCondition }[] = loan.returned_at
        ? await manager.query(
            `SELECT h."old_condition" AS "from", h."new_condition" AS "to" FROM "copy_history" h JOIN "loans" n USING ("loan_id")
             WHERE h."loan_id" = $1 AND h."kind" = 'CONDITION' AND h."created_at" >= n."returned_at"`,
            [loanId],
          )
        : [];
      if (!entries.some((e) => gotWorse(e.from, e.to))) {
        throw new BadRequestException("This book wasn't recorded as worse when it came back.");
      }
      const [charged] = await manager.query(`SELECT 1 FROM "fines" WHERE "loan_id" = $1 AND "fine_type" = 'DAMAGE_FEE'`, [loanId]);
      if (charged) throw new ConflictException('A damage fee was already charged for this loan.');
      const [settings] = await manager.query(
        `SELECT ("value"->>'damageFee')::float AS "fee" FROM "library_settings"
         WHERE "library_id" = $1 AND "setting_key" = 'circulation_policy'`,
        [libraryId],
      );
      const amount: number = settings?.fee ?? DEFAULT_DAMAGE_FEE;
      if (amount <= 0) throw new BadRequestException("This library doesn't charge a damage fee.");
      return this.assess(manager, organizationId, libraryId, staffUserId, {
        readerUserId: loan.reader_user_id,
        loanId,
        fineType: FineType.DAMAGE_FEE,
        amount,
        notes: 'damage to a returned book',
      });
    });
  }

  private async assess(
    manager: EntityManager,
    organizationId: string,
    libraryId: string,
    staffUserId: string,
    dto: CreateManualFineDto,
  ): Promise<FineDto> {
    const fine = this.extractRow(
      await manager.query(
        `INSERT INTO "fines" (
          "library_id", "reader_user_id", "loan_id", "fine_type", "amount", "outstanding_amount", "status", "created_at", "updated_at"
        ) VALUES ($1, $2, $3, $4, $5, $5, 'UNPAID', NOW(), NOW())
        RETURNING *`,
        [
          libraryId,
          dto.readerUserId,
          dto.loanId || null,
          dto.fineType,
          dto.amount.toFixed(2),
        ],
      ),
    );

    // Record Audit Log
    await this.auditService.log(
      organizationId,
      {
        libraryId,
        actorUserId: staffUserId,
        action: 'CREATE_MANUAL_FINE',
        entityType: 'FINE',
        entityId: fine.fine_id,
        newValue: {
          readerUserId: dto.readerUserId,
          fineType: dto.fineType,
          amount: dto.amount,
          notes: dto.notes,
        },
      },
      manager,
    );

    // Emit Notification
    await this.notificationsService.createNotification(
      organizationId,
      {
        userId: dto.readerUserId,
        libraryId,
        eventType: 'FINE_INCURRED',
        title: `Library Fine Assessed: ${dto.fineType}`,
        body: `A fine of ${dto.amount.toFixed(2)} was charged for ${dto.notes || dto.fineType}. Outstanding: ${dto.amount.toFixed(2)}.`,
        dedupeKey: `notif-fine-${fine.fine_id}`,
        payload: { fineId: fine.fine_id, amount: dto.amount },
      },
      manager,
    );

    return {
      fineId: fine.fine_id,
      libraryId: fine.library_id,
      readerUserId: fine.reader_user_id,
      loanId: fine.loan_id,
      fineType: fine.fine_type,
      fineDate: null,
      amount: parseFloat(fine.amount),
      outstandingAmount: parseFloat(fine.outstanding_amount),
      status: FineStatus.UNPAID,
      createdAt: new Date(fine.created_at).toISOString(),
      updatedAt: new Date(fine.updated_at).toISOString(),
    };
  }

  /**
   * Idempotent Overdue Fine Engine:
   * Specification requirement: Make overdue-fine generation idempotent so the same
   * reader/copy/day cannot be charged twice. An extension must not erase already accrued fines.
   * Uses unique index (loan_id, fine_date, fine_type) with ON CONFLICT DO NOTHING.
   */
  async generateOverdueFines(
    organizationId: string,
    libraryId: string,
  ): Promise<GenerateOverdueFinesResponse> {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);

    return tenantDs.transaction(async (manager) => {
      const policy = await this.getCirculationPolicy(manager, libraryId);
      const dailyRate = policy.dailyOverdueFineRate;
      const calendar = await loadLibraryCalendar(manager, libraryId);
      const rules = await loadFineRules(manager, libraryId);
      const amnesties = await loadAmnesties(manager, libraryId);

      // Find all active loans that are overdue (due_at < NOW())
      const overdueLoans = await manager.query(
        `SELECT l.*, c.barcode, b.title as "bookTitle", e.format, e.replacement_cost::float as "replacementCost"
         FROM "loans" l
         JOIN "book_copies" c ON c.copy_id = l.copy_id
         JOIN "book_editions" e ON e.edition_id = c.edition_id
         JOIN "books" b ON b.book_id = e.book_id
         WHERE l.library_id = $1 AND l.status IN ('ACTIVE', 'OVERDUE') AND l.due_at < NOW()
         FOR UPDATE OF l`,
        [libraryId],
      );

      let finesGeneratedCount = 0;
      let totalFineAmount = 0;
      const now = new Date();

      for (const loan of overdueLoans) {
        // Mark loan status OVERDUE if still ACTIVE
        if (loan.status === 'ACTIVE') {
          await manager.query(`UPDATE "loans" SET "status" = 'OVERDUE' WHERE "loan_id" = $1`, [loan.loan_id]);
        }

        const dueDate = new Date(loan.due_at);
        const dayDifference = Math.floor((now.getTime() - dueDate.getTime()) / (1000 * 60 * 60 * 24));

        if (dayDifference <= 0) continue;

        const days: OverdueDay[] = [];
        for (let dayOffset = 1; dayOffset <= dayDifference; dayOffset++) {
          const fineDateObj = new Date(dueDate.getTime() + dayOffset * 24 * 60 * 60 * 1000);
          days.push({ localDate: calendar.localDate(fineDateObj), fineDate: fineDateObj.toISOString().split('T')[0] });
        }
        const existing: { date: string; amount: number }[] = await manager.query(
          `SELECT "fine_date"::text AS "date", "amount"::float AS "amount" FROM "fines"
           WHERE "loan_id" = $1 AND "fine_type" = 'OVERDUE_DAILY'`,
          [loan.loan_id],
        );
        const charges = overdueCharges({
          days,
          format: loan.format,
          replacementCost: loan.replacementCost,
          normalRate: dailyRate,
          rules,
          amnesties,
          isClosed: (date) => calendar.isClosed(date),
          charged: { dates: new Set(existing.map((f) => f.date)), total: existing.reduce((sum, f) => sum + f.amount, 0) },
        });

        let loanNewFines = 0;
        let loanNewAmount = 0;
        for (const { fineDate, amount } of charges) {

          // Idempotent insertion protected by idx_unique_daily_overdue_fine
          const insertRes = await manager.query(
            `INSERT INTO "fines" (
              "library_id", "reader_user_id", "loan_id", "fine_type", "fine_date",
              "amount", "outstanding_amount", "status", "created_at", "updated_at"
            ) VALUES ($1, $2, $3, 'OVERDUE_DAILY', $4, $5, $5, 'UNPAID', NOW(), NOW())
            ON CONFLICT ("loan_id", "fine_date", "fine_type") WHERE "fine_date" IS NOT NULL DO NOTHING
            RETURNING "fine_id"`,
            [libraryId, loan.reader_user_id, loan.loan_id, fineDate, amount.toFixed(2)],
          );

          if (insertRes.length > 0) {
            finesGeneratedCount++;
            loanNewFines++;
            loanNewAmount += amount;
            totalFineAmount += amount;
          }
        }

        // Notify reader if new overdue fine occurred
        if (loanNewFines > 0) {
          const todayStr = now.toISOString().split('T')[0];
          await this.notificationsService.createNotification(
            organizationId,
            {
              userId: loan.reader_user_id,
              libraryId,
              eventType: 'LOAN_OVERDUE_FINE',
              title: `Overdue Fine Assessed: ${loan.bookTitle}`,
              body: `Your loan for "${loan.bookTitle}" (${loan.barcode}) is overdue. New late fines: ${policy.currencyCode} ${loanNewAmount.toFixed(2)}.`,
              dedupeKey: `notif-overdue-${loan.loan_id}-${todayStr}`,
              payload: { loanId: loan.loan_id, newFinesCount: loanNewFines, amount: loanNewAmount },
            },
            manager,
          );
        }
      }

      await startAmnesties(
        { audit: this.auditService, notifications: this.notificationsService },
        manager,
        organizationId,
        libraryId,
        calendar.localDate(now),
      );

      this.logger.log(
        `Overdue fine generator for library ${libraryId}: checked ${overdueLoans.length} overdue loans, generated ${finesGeneratedCount} fines (${policy.currencyCode} ${totalFineAmount.toFixed(2)}).`,
      );

      return {
        finesGeneratedCount,
        totalFineAmount,
        loansCheckedCount: overdueLoans.length,
      };
    });
  }

  /**
   * Settles an outstanding fine using reader's branch wallet balance.
   * Requirement: Fine debt is distinct from payments.
   * Transactionally checks balance, debits wallet (append-only ledger), and updates fine status to PAID.
   */
  async payFine(
    organizationId: string,
    libraryId: string,
    actorUserId: string,
    fineId: string,
    dto: PayFineDto,
    /** The caller, or a child they look after */
    forReader = actorUserId,
  ): Promise<{ fine: FineDto; newWalletBalance: number }> {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);

    return tenantDs.transaction(async (manager) => {
      // 1. Lock Fine FOR UPDATE
      const fineRows = await manager.query(
        `SELECT * FROM "fines" WHERE "fine_id" = $1 AND "library_id" = $2 FOR UPDATE`,
        [fineId, libraryId],
      );

      if (fineRows.length === 0) {
        throw new NotFoundException(`Fine '${fineId}' not found`);
      }
      const fine = fineRows[0];

      // Payment debits the caller's own wallet, for their own fines or their child's.
      // (Staff who want to clear a fine use the audited waiver instead.)
      if (fine.reader_user_id !== forReader) {
        throw new ForbiddenException('Access denied: You can only pay your own fines');
      }

      if ([FineStatus.PAID, FineStatus.WAIVED].includes(fine.status)) {
        throw new BadRequestException(`Cannot settle fine: current status is already ${fine.status}`);
      }

      const outstanding = parseFloat(fine.outstanding_amount);
      if (outstanding <= 0) {
        throw new BadRequestException('Fine has no outstanding balance');
      }

      // 2. Lock the payer's wallet FOR UPDATE
      const wallet = await this.walletService.getOrCreateWallet(manager, libraryId, actorUserId);
      const [lockedWallet] = await manager.query(
        `SELECT * FROM "wallets" WHERE "wallet_id" = $1 FOR UPDATE`,
        [wallet.wallet_id],
      );

      const walletBalance = parseFloat(lockedWallet.balance_cache || '0');

      if (walletBalance < outstanding) {
        throw new BadRequestException(
          `Insufficient wallet balance (${lockedWallet.currency_code} ${walletBalance.toFixed(2)}) to settle fine of ${lockedWallet.currency_code} ${outstanding.toFixed(2)}. Please top up your wallet first.`,
        );
      }

      const newWalletBalance = walletBalance - outstanding;
      const idempotencyKey = dto.idempotencyKey || `pay-${fineId}-${randomUUID()}`;

      // 3. Deduct wallet balance
      await manager.query(
        `UPDATE "wallets" SET "balance_cache" = $1, "updated_at" = NOW() WHERE "wallet_id" = $2`,
        [newWalletBalance.toFixed(2), wallet.wallet_id],
      );

      // 4. Append DEBIT transaction to wallet_transactions ledger
      const tx = this.extractRow(
        await manager.query(
          `INSERT INTO "wallet_transactions" (
            "wallet_id", "fine_id", "loan_id", "transaction_type", "direction", "amount",
            "currency_code", "idempotency_key", "notes", "created_at"
          ) VALUES ($1, $2, $3, 'FINE_SETTLEMENT', 'DEBIT', $4, $5, $6, $7, NOW())
          RETURNING *`,
          [
            wallet.wallet_id,
            fine.fine_id,
            fine.loan_id,
            outstanding.toFixed(2),
            lockedWallet.currency_code,
            idempotencyKey,
            `Settlement for fine (${fine.fine_type})`,
          ],
        ),
      );

      // 5. Update fine state to PAID
      const updatedFine = this.extractRow(
        await manager.query(
          `UPDATE "fines"
           SET "outstanding_amount" = 0.00, "status" = 'PAID', "updated_at" = NOW()
           WHERE "fine_id" = $1
           RETURNING *`,
          [fineId],
        ),
      );

      // 6. Record Audit Log
      await this.auditService.log(
        organizationId,
        {
          libraryId,
          actorUserId,
          action: 'PAY_FINE',
          entityType: 'FINE',
          entityId: fineId,
          oldValue: { status: fine.status, outstanding_amount: outstanding },
          newValue: {
            status: 'PAID',
            outstanding_amount: 0,
            transactionId: tx.transaction_id,
            paidAmount: outstanding,
          },
        },
        manager,
      );

      // 7. Emit Notification
      await this.notificationsService.createNotification(
        organizationId,
        {
          userId: fine.reader_user_id,
          libraryId,
          eventType: 'FINE_PAID_SUCCESS',
          title: `Fine Settled (${lockedWallet.currency_code} ${outstanding.toFixed(2)})`,
          body: `Fine for ${fine.fine_type} was paid from your wallet. Remaining balance: ${lockedWallet.currency_code} ${newWalletBalance.toFixed(2)}.`,
          dedupeKey: `notif-fine-paid-${fineId}`,
          payload: { fineId, paidAmount: outstanding, newWalletBalance },
        },
        manager,
      );

      return {
        fine: {
          fineId: updatedFine.fine_id,
          libraryId: updatedFine.library_id,
          readerUserId: updatedFine.reader_user_id,
          loanId: updatedFine.loan_id,
          fineType: updatedFine.fine_type,
          fineDate: updatedFine.fine_date ?? null,
          amount: parseFloat(updatedFine.amount),
          outstandingAmount: 0.0,
          status: FineStatus.PAID,
          createdAt: new Date(updatedFine.created_at).toISOString(),
          updatedAt: new Date(updatedFine.updated_at).toISOString(),
        },
        newWalletBalance,
      };
    });
  }

  /**
   * Waives an outstanding fine debt.
   * Requirement: Fine waivers must record the actor, reason, timestamp, and ledger effects.
   */
  async waiveFine(
    organizationId: string,
    libraryId: string,
    staffUserId: string,
    fineId: string,
    dto: WaiveFineDto,
    ownAllowed = true,
  ): Promise<FineDto> {
    await this.waiveFines(organizationId, libraryId, staffUserId, { fineIds: [fineId], reason: dto.reason }, ownAllowed);
    return this.getFineById(organizationId, libraryId, fineId);
  }

  /** Waives several fines for one reason: all of them, or none if any is already settled. */
  async waiveFines(
    organizationId: string,
    libraryId: string,
    staffUserId: string,
    dto: WaiveFinesDto,
    ownAllowed = true,
  ): Promise<WaiveFinesResponse> {
    const reason = dto.reason?.trim();
    if (!reason) {
      throw new BadRequestException('A non-empty waiver reason is required to waive library fines');
    }
    const fineIds = [...new Set(dto.fineIds)];
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);

    return tenantDs.transaction(async (manager) => {
      const fines = await this.lockFines(manager, libraryId, fineIds);
      if (!ownAllowed && fines.some((f) => f.reader_user_id === staffUserId)) {
        throw new ForbiddenException("You can't waive your own fines. Ask someone else at the library.");
      }
      const settled = fines.find((f) => [FineStatus.PAID, FineStatus.WAIVED].includes(f.status));
      if (settled) {
        throw new BadRequestException(
          fines.length === 1
            ? `Cannot waive fine: current status is already ${settled.status}`
            : 'Nothing was waived: some of these fines are already paid or waived. Refresh and try again.',
        );
      }

      // Each reader gets one message about all their fines in this batch.
      const byReader = new Map<string, any[]>();
      for (const fine of fines) byReader.set(fine.reader_user_id, [...(byReader.get(fine.reader_user_id) ?? []), fine]);
      let totalWaived = 0;
      for (const [readerUserId, theirs] of byReader) {
        const amount = theirs.reduce((sum, f) => sum + parseFloat(f.outstanding_amount), 0);
        totalWaived += amount;
        const notificationKey = `notif-fines-waived-${randomUUID()}`;
        for (const fine of theirs) {
          const outstanding = parseFloat(fine.outstanding_amount);
          await manager.query(
            `UPDATE "fines" SET "status" = 'WAIVED', "outstanding_amount" = 0.00, "updated_at" = NOW() WHERE "fine_id" = $1`,
            [fine.fine_id],
          );
          await this.auditService.log(
            organizationId,
            {
              libraryId,
              actorUserId: staffUserId,
              action: 'WAIVE_FINE',
              entityType: 'FINE',
              entityId: fine.fine_id,
              oldValue: { status: fine.status, outstanding_amount: outstanding },
              newValue: {
                status: 'WAIVED',
                outstanding_amount: 0.0,
                waivedAmount: outstanding,
                reason,
                waivedByStaffUserId: staffUserId,
                waivedAt: new Date().toISOString(),
                notificationKey,
              },
            },
            manager,
          );
        }
        await this.notificationsService.createNotification(
          organizationId,
          {
            userId: readerUserId,
            libraryId,
            eventType: 'FINE_WAIVED',
            title: theirs.length === 1 ? `Fine Waived: ${theirs[0].fine_type}` : `${theirs.length} Fines Waived`,
            body: `Your ${theirs.length === 1 ? 'fine' : 'fines'} of ${amount.toFixed(2)} ${theirs.length === 1 ? 'was' : 'were'} waived by staff. Reason: "${reason}".`,
            dedupeKey: notificationKey,
            payload: { fineIds: theirs.map((f) => f.fine_id), waivedAmount: amount, reason },
          },
          manager,
        );
      }

      this.logger.log(`${fines.length} fine(s) waived by staff ${staffUserId}. Reason: "${reason}"`);
      return { waived: fines.length, totalWaived };
    });
  }

  /** Takes back waivers the same staff member made moments ago: the fines are owed again. */
  async undoWaive(
    organizationId: string,
    libraryId: string,
    staffUserId: string,
    ids: string[],
  ): Promise<{ undone: boolean }> {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    return tenantDs.transaction(async (manager) => {
      const fines = await this.lockFines(manager, libraryId, [...new Set(ids)]);
      for (const fine of fines) {
        const { oldValue, newValue } = await findUndoable(manager, {
          libraryId,
          actorUserId: staffUserId,
          action: 'WAIVE_FINE',
          entityId: fine.fine_id,
        });
        if (fine.status !== FineStatus.WAIVED) throw new ConflictException('This waiver has already been undone.');
        await manager.query(
          `UPDATE "fines" SET "status" = $2, "outstanding_amount" = $3, "updated_at" = NOW() WHERE "fine_id" = $1`,
          [fine.fine_id, oldValue.status, oldValue.outstanding_amount],
        );
        await manager.query(`DELETE FROM "notifications" WHERE "dedupe_key" = $1`, [newValue.notificationKey]);
        await this.auditService.log(
          organizationId,
          {
            libraryId,
            actorUserId: staffUserId,
            action: 'UNDO_WAIVE_FINE',
            entityType: 'FINE',
            entityId: fine.fine_id,
            oldValue: { status: 'WAIVED', outstanding_amount: 0 },
            newValue: oldValue,
          },
          manager,
        );
      }
      return { undone: true };
    });
  }

  /** In a fixed order, so two batches can't each hold a fine the other needs. */
  private async lockFines(manager: EntityManager, libraryId: string, fineIds: string[]): Promise<any[]> {
    const fines = await manager.query(
      `SELECT * FROM "fines" WHERE "fine_id" = ANY($1::uuid[]) AND "library_id" = $2 ORDER BY "fine_id" FOR UPDATE`,
      [fineIds, libraryId],
    );
    if (fines.length !== fineIds.length) {
      throw new NotFoundException(
        fineIds.length === 1 ? `Fine '${fineIds[0]}' not found` : 'Some of these fines are not in this library.',
      );
    }
    return fines;
  }

  /**
   * Retrieves a single fine by ID.
   */
  async getFineById(
    organizationId: string,
    libraryId: string,
    fineId: string,
  ): Promise<FineDto> {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    const rows = await tenantDs.query(
      `SELECT
        f.*,
        b.title as "bookTitle",
        c.barcode,
        rp.display_name as "readerName"
       FROM "fines" f
       LEFT JOIN "loans" l ON l.loan_id = f.loan_id
       LEFT JOIN "book_copies" c ON c.copy_id = l.copy_id
       LEFT JOIN "book_editions" e ON e.edition_id = c.edition_id
       LEFT JOIN "books" b ON b.book_id = e.book_id
       LEFT JOIN "reader_profiles" rp ON rp.user_id = f.reader_user_id
       WHERE f.fine_id = $1 AND f.library_id = $2`,
      [fineId, libraryId],
    );

    if (rows.length === 0) {
      throw new NotFoundException(`Fine '${fineId}' not found`);
    }

    const r = rows[0];
    return {
      fineId: r.fine_id,
      libraryId: r.library_id,
      readerUserId: r.reader_user_id,
      readerName: r.readerName || undefined,
      loanId: r.loan_id,
      bookTitle: r.bookTitle || undefined,
      barcode: r.barcode || undefined,
      fineType: r.fine_type as FineType,
      fineDate: r.fine_date ?? null,
      amount: parseFloat(r.amount),
      outstandingAmount: parseFloat(r.outstanding_amount),
      status: r.status as FineStatus,
      createdAt: new Date(r.created_at).toISOString(),
      updatedAt: new Date(r.updated_at).toISOString(),
    };
  }
}
