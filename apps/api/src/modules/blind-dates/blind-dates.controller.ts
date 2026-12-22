import {
  BadRequestException, Body, ConflictException, Controller, Delete, Get, HttpCode, HttpStatus, NotFoundException, Param, ParseUUIDPipe, Post, UseGuards,
} from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength, MinLength } from 'class-validator';
import { BlindDateDto, CopyStatus, StaffBlindDateDto } from '@library/contracts';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequireLibraryStaff } from '../../common/decorators/require-library-staff.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { LibraryAccessGuard } from '../../common/guards/library-access.guard';
import { OrgRoleGuard } from '../../common/guards/org-role.guard';
import { AuditService } from '../audit/audit.service';
import { TenantConnectionService } from '../tenant-connection/tenant-connection.service';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
/** A blind date ends when its copy is lent (LoansService.checkout). */
const OPEN = `"blind_dates" d JOIN "book_copies" c USING ("copy_id") JOIN "book_editions" e USING ("edition_id") JOIN "books" b USING ("book_id")
  WHERE d."library_id" = $1 AND d."taken_at" IS NULL`;
const ON_SHELF = `(c."status" = 'AVAILABLE' AND NOT c."reference_only")`;

export class AddBlindDateDto {
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: "Scan the copy's barcode." })
  @MaxLength(100)
  barcode!: string;

  @Transform(trim)
  @IsString()
  @MinLength(10, { message: 'Write a little more, to make someone curious.' })
  @MaxLength(500)
  teaser!: string;

  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Say what kind of book it is.' })
  @MaxLength(100)
  genre!: string;
}

/** Books readers choose by a teaser. Which book it is must never be in what a reader gets. */
@Controller('organizations/:orgId/libraries/:libraryId/blind-dates')
@UseGuards(JwtAuthGuard, OrgRoleGuard, LibraryAccessGuard)
export class BlindDatesController {
  constructor(
    private readonly tenantConnectionService: TenantConnectionService,
    private readonly auditService: AuditService,
  ) {}

  @Get()
  async list(@Param('orgId') org: string, @Param('libraryId') lib: string): Promise<BlindDateDto[]> {
    const db = await this.tenantConnectionService.getTenantConnection(org);
    return db.query(
      `SELECT d."blind_date_id" AS "blindDateId", d."number", d."teaser", d."genre" FROM ${OPEN} AND ${ON_SHELF} ORDER BY d."number"`,
      [lib],
    );
  }

  @Get('all')
  @RequireLibraryStaff()
  async forStaff(@Param('orgId') org: string, @Param('libraryId') lib: string): Promise<StaffBlindDateDto[]> {
    const db = await this.tenantConnectionService.getTenantConnection(org);
    return db.query(
      `SELECT d."blind_date_id" AS "blindDateId", d."number", d."teaser", d."genre", c."barcode", b."title" AS "bookTitle", ${ON_SHELF} AS "shown"
       FROM ${OPEN} ORDER BY d."number"`,
      [lib],
    );
  }

  @Post()
  @RequireLibraryStaff()
  async add(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: AddBlindDateDto,
  ): Promise<{ number: number }> {
    const db = await this.tenantConnectionService.getTenantConnection(org);
    return db.transaction(async (manager) => {
      await manager.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`blind-dates:${lib}`]);
      const [copy] = await manager.query(
        `SELECT c."copy_id" AS "id", c."status", c."reference_only" AS "referenceOnly", b."title",
                (SELECT string_agg(a."name", '|') FROM "book_authors" ba JOIN "authors" a USING ("author_id") WHERE ba."book_id" = b."book_id") AS "authors",
                EXISTS (SELECT 1 FROM "blind_dates" d WHERE d."copy_id" = c."copy_id" AND d."taken_at" IS NULL) AS "already"
         FROM "book_copies" c JOIN "book_editions" e USING ("edition_id") JOIN "books" b USING ("book_id")
         WHERE c."library_id" = $1 AND UPPER(c."barcode") = UPPER($2)`,
        [lib, dto.barcode],
      );
      if (!copy) throw new NotFoundException(`No copy here has the barcode ${dto.barcode}.`);
      if (copy.already) throw new ConflictException('This copy is a blind date already.');
      if (copy.status !== CopyStatus.AVAILABLE || copy.referenceOnly) throw new ConflictException('Only a copy that is on the shelf and can be lent will do.');
      const said = `${dto.teaser} ${dto.genre}`.toLowerCase();
      const given = [copy.title, ...(copy.authors?.split('|') ?? [])].find((name: string) => said.includes(name.toLowerCase()));
      if (given) throw new BadRequestException(`"${given}" gives it away. Leave the title and author out.`);
      const [{ id, number }] = await manager.query(
        `INSERT INTO "blind_dates" ("library_id", "number", "copy_id", "teaser", "genre", "created_by_user_id")
         VALUES ($1, (SELECT COALESCE(MAX("number"), 0) + 1 FROM "blind_dates" WHERE "library_id" = $1), $2, $3, $4, $5)
         RETURNING "blind_date_id" AS "id", "number"`,
        [lib, copy.id, dto.teaser, dto.genre, user.userId],
      );
      await this.auditService.log(
        org,
        { libraryId: lib, actorUserId: user.userId, action: 'BLIND_DATE_ADDED', entityType: 'BLIND_DATE', entityId: id, newValue: { number, barcode: dto.barcode } },
        manager,
      );
      return { number };
    });
  }

  @Delete(':id')
  @RequireLibraryStaff()
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(@Param('orgId') org: string, @Param('libraryId') lib: string, @Param('id', new ParseUUIDPipe()) id: string): Promise<void> {
    const db = await this.tenantConnectionService.getTenantConnection(org);
    const [, removed] = await db.query(`DELETE FROM "blind_dates" WHERE "library_id" = $1 AND "blind_date_id" = $2 AND "taken_at" IS NULL`, [lib, id]);
    if (!removed) throw new NotFoundException('That blind date is gone already.');
  }
}
