import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { CopyStatus, ShelfOptionDto, UpdateCopiesResponse } from '@library/contracts';
import { TenantConnectionService } from '../tenant-connection/tenant-connection.service';
import { AuditService } from '../audit/audit.service';
import { recordCondition } from '../copy-care/copy-history';
import { setReferenceOnly } from '../copy-care/reference-copies';
import { releaseCopy } from '../circulation/release-copy';
import { UpdateCopiesDto } from './dto/catalog.dto';

const SHOWN_BARCODES = 5;
const listBarcodes = (copies: { barcode: string }[]) => {
  const shown = copies.slice(0, SHOWN_BARCODES).map((c) => c.barcode).join(', ');
  return copies.length > SHOWN_BARCODES ? `${shown} and ${copies.length - SHOWN_BARCODES} more` : shown;
};

/** Changes many copies at once: all of them, or none if any can't be changed. */
@Injectable()
export class CopyBatchService {
  constructor(
    private readonly tenantConnectionService: TenantConnectionService,
    private readonly auditService: AuditService,
  ) {}

  async getShelves(organizationId: string, libraryId: string): Promise<ShelfOptionDto[]> {
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);
    return tenantDs.query(
      `SELECT "location_id" AS "locationId", "code", "name" FROM "locations"
       WHERE "library_id" = $1 AND "location_type" = 'SHELF' ORDER BY "code"`,
      [libraryId],
    );
  }

  async updateCopies(
    organizationId: string,
    libraryId: string,
    actorUserId: string,
    dto: UpdateCopiesDto,
  ): Promise<UpdateCopiesResponse> {
    if ([dto.status, dto.condition, dto.homeLocationId, dto.referenceOnly].filter((change) => change !== undefined).length !== 1) {
      throw new BadRequestException('Choose one change to make: status, condition, shelf or whether it is lent.');
    }
    const copyIds = [...new Set(dto.copyIds)];
    const tenantDs = await this.tenantConnectionService.getTenantConnection(organizationId);

    return tenantDs.transaction(async (manager) => {
      // In a fixed order, so two batches can't each hold a copy the other needs.
      const copies = await manager.query(
        `SELECT * FROM "book_copies" WHERE "library_id" = $1 AND "copy_id" = ANY($2::uuid[]) ORDER BY "copy_id" FOR UPDATE`,
        [libraryId, copyIds],
      );
      if (copies.length !== copyIds.length) {
        throw new NotFoundException('Some of these copies are no longer in this library. Refresh and try again.');
      }
      if (dto.homeLocationId) {
        const [shelf] = await manager.query(
          `SELECT 1 FROM "locations" WHERE "location_id" = $1 AND "library_id" = $2 AND "location_type" = 'SHELF'`,
          [dto.homeLocationId, libraryId],
        );
        if (!shelf) throw new NotFoundException('That shelf is not in this library.');
      }

      const [column, value] = dto.status
        ? ['status', dto.status]
        : dto.condition
          ? ['condition', dto.condition]
          : dto.homeLocationId
            ? ['home_location_id', dto.homeLocationId]
            : ['reference_only', dto.referenceOnly!];
      // A copy on hold for someone is back in circulation already.
      const changing = copies.filter(
        (c: any) => c[column] !== value && !(value === CopyStatus.AVAILABLE && c.status === CopyStatus.ON_HOLD),
      );

      if (dto.status) {
        const busy = changing.filter((c: any) => [CopyStatus.LOANED, CopyStatus.ON_HOLD].includes(c.status));
        if (busy.length > 0) {
          throw new ConflictException(
            `Nothing was changed. On loan or on hold: ${listBarcodes(busy)}. Return the loan or cancel the hold first.`,
          );
        }
      }

      if (dto.referenceOnly) {
        const promised = changing.filter((c: any) => c.status === CopyStatus.ON_HOLD);
        if (promised.length > 0) {
          throw new ConflictException(`Nothing was changed. Set aside for a reader: ${listBarcodes(promised)}. Cancel the hold first.`);
        }
      }

      const moving = changing.filter((c: any) => c.status === CopyStatus.IN_TRANSIT);
      if (moving.length > 0) {
        throw new ConflictException(`Nothing was changed. On the way to another branch: ${listBarcodes(moving)}.`);
      }

      for (const copy of changing) {
        if (dto.referenceOnly !== undefined) {
          await setReferenceOnly(manager, copy, dto.referenceOnly);
        } else if (dto.status === CopyStatus.AVAILABLE) {
          await releaseCopy(manager, { copyId: copy.copy_id, editionId: copy.edition_id, libraryId });
        } else if (dto.homeLocationId) {
          await manager.query(
            // A copy standing on its old shelf moves with it; one on loan or a hold shelf stays where it is.
            `UPDATE "book_copies"
             SET "current_location_id" = CASE WHEN "current_location_id" = "home_location_id" THEN $2::uuid
                                              ELSE "current_location_id" END,
                 "home_location_id" = $2, "updated_at" = NOW()
             WHERE "copy_id" = $1`,
            [copy.copy_id, value],
          );
        } else {
          await manager.query(`UPDATE "book_copies" SET "${column}" = $2, "updated_at" = NOW() WHERE "copy_id" = $1`, [
            copy.copy_id,
            value,
          ]);
        }
        if (dto.condition) {
          await recordCondition(manager, {
            libraryId, copyId: copy.copy_id, actorUserId, from: copy.condition, to: dto.condition,
          });
        }
        await this.auditService.log(
          organizationId,
          {
            libraryId,
            actorUserId,
            action: 'UPDATE_COPY',
            entityType: 'BOOK_COPY',
            entityId: copy.copy_id,
            oldValue: { [column]: copy[column] },
            newValue: { barcode: copy.barcode, [column]: value, ...(dto.reason?.trim() ? { reason: dto.reason.trim() } : {}) },
          },
          manager,
        );
      }
      return { updated: changing.length, unchanged: copies.length - changing.length };
    });
  }
}
