import { Injectable, NotFoundException } from '@nestjs/common';
import { Audience } from '@library/contracts';
import { AuditService } from '../audit/audit.service';
import { TenantConnectionService } from '../tenant-connection/tenant-connection.service';

@Injectable()
export class BookAudienceService {
  constructor(
    private readonly tenantConnectionService: TenantConnectionService,
    private readonly auditService: AuditService,
  ) {}

  /** Who the book is for; null leaves it to its categories. A child's card can be limited by it. */
  async set(organizationId: string, libraryId: string, actorUserId: string, bookId: string, audience: Audience | null): Promise<void> {
    const db = await this.tenantConnectionService.getTenantConnection(organizationId);
    await db.transaction(async (manager) => {
      const [book] = await manager.query(`SELECT "audience" FROM "books" WHERE "book_id" = $1 FOR UPDATE`, [bookId]);
      if (!book) throw new NotFoundException('That book is not in the catalog.');
      await manager.query(`UPDATE "books" SET "audience" = $2 WHERE "book_id" = $1`, [bookId, audience]);
      await this.auditService.log(
        organizationId,
        {
          libraryId,
          actorUserId,
          action: 'BOOK_AUDIENCE_SET',
          entityType: 'BOOK',
          entityId: bookId,
          oldValue: { audience: book.audience },
          newValue: { audience },
        },
        manager,
      );
    });
  }
}
