import {
  Body, Controller, Get, Header, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Put, Query, StreamableFile, UseGuards,
} from '@nestjs/common';
import { OrgRole, WeedingCandidateDto } from '@library/contracts';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequireLibraryStaff } from '../../common/decorators/require-library-staff.decorator';
import { RequireOrgRole } from '../../common/decorators/require-org-role.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { LibraryAccessGuard } from '../../common/guards/library-access.guard';
import { OrgRoleGuard } from '../../common/guards/org-role.guard';
import { TenantConnectionService } from '../tenant-connection/tenant-connection.service';
import {
  CancelReplacementDto,
  CompleteStocktakeDto,
  CreateReplacementDto,
  MarkLoanLostDto,
  ReceiveReplacementDto,
  ReplacementsQueryDto,
  ResolveAlertDto,
  StartStocktakeDto,
  StocktakeScanDto,
  WeedingQueryDto,
} from './dto';
import { loadPhoto, savePhoto } from './copy-photos';
import { ReplacementsService } from './replacements.service';
import { StocktakesService } from './stocktakes.service';
import { weedingCandidates } from './weeding';

const uuid = () => new ParseUUIDPipe();

/** Looking after copies, for library staff. Only owners and admins approve spending on a replacement. */
@Controller('organizations/:orgId/libraries/:libraryId')
@UseGuards(JwtAuthGuard, OrgRoleGuard, LibraryAccessGuard)
@RequireLibraryStaff('CATALOG')
export class CopyCareController {
  constructor(
    private readonly replacements: ReplacementsService,
    private readonly stocktakes: StocktakesService,
    private readonly tenantConnectionService: TenantConnectionService,
  ) {}

  @Get('replacements')
  listReplacements(@Param('orgId') org: string, @Param('libraryId') lib: string, @Query() query: ReplacementsQueryDto) {
    return this.replacements.list(org, lib, query);
  }

  @Post('replacements')
  createReplacement(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateReplacementDto,
  ) {
    return this.replacements.create(org, lib, user.userId, dto);
  }

  @Post('replacements/:id/approve')
  @RequireOrgRole(OrgRole.OWNER, OrgRole.ADMIN)
  @HttpCode(HttpStatus.OK)
  approveReplacement(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuid()) id: string,
  ) {
    return this.replacements.advance(org, lib, user.userId, id, 'APPROVED');
  }

  @Post('replacements/:id/order')
  @HttpCode(HttpStatus.OK)
  orderReplacement(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuid()) id: string,
  ) {
    return this.replacements.advance(org, lib, user.userId, id, 'ORDERED');
  }

  @Post('replacements/:id/receive')
  @HttpCode(HttpStatus.OK)
  receiveReplacement(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuid()) id: string,
    @Body() dto: ReceiveReplacementDto,
  ) {
    return this.replacements.receive(org, lib, user.userId, id, dto.barcode);
  }

  @Post('replacements/:id/cancel')
  @HttpCode(HttpStatus.OK)
  cancelReplacement(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuid()) id: string,
    @Body() dto: CancelReplacementDto,
  ) {
    return this.replacements.cancel(org, lib, user.userId, id, dto.reason);
  }

  @Get('copies/:copyId/history')
  copyHistory(@Param('orgId') org: string, @Param('libraryId') lib: string, @Param('copyId', uuid()) copyId: string) {
    return this.replacements.history(org, lib, copyId);
  }

  /** The body is the image itself. */
  @Put('copies/:copyId/history/:entryId/photo')
  @RequireLibraryStaff('CATALOG', 'CHECK_IN', 'CHECKOUT')
  @HttpCode(HttpStatus.NO_CONTENT)
  async addPhoto(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @Param('copyId', uuid()) copyId: string,
    @Param('entryId', uuid()) entryId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() image: unknown,
  ): Promise<void> {
    const db = await this.tenantConnectionService.getTenantConnection(org);
    await savePhoto(db, { libraryId: lib, copyId, entryId, actorUserId: user.userId }, image);
  }

  @Get('copies/:copyId/history/:entryId/photo')
  @Header('Cache-Control', 'private, max-age=86400')
  async photo(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @Param('copyId', uuid()) copyId: string,
    @Param('entryId', uuid()) entryId: string,
  ): Promise<StreamableFile> {
    const { type, image } = await loadPhoto(await this.tenantConnectionService.getTenantConnection(org), lib, copyId, entryId);
    return new StreamableFile(image, { type });
  }

  @Get('condition-alerts')
  conditionAlerts(@Param('orgId') org: string, @Param('libraryId') lib: string) {
    return this.replacements.alerts(org, lib);
  }

  @Post('condition-alerts/:copyId')
  @HttpCode(HttpStatus.OK)
  resolveAlert(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('copyId', uuid()) copyId: string,
    @Body() dto: ResolveAlertDto,
  ) {
    return this.replacements.resolveAlert(org, lib, user.userId, copyId, dto);
  }

  @Post('circulation/loans/:loanId/lost')
  @RequireLibraryStaff()
  @HttpCode(HttpStatus.OK)
  markLoanLost(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('loanId', uuid()) loanId: string,
    @Body() dto: MarkLoanLostDto,
  ) {
    return this.replacements.markLoanLost(org, lib, user.userId, loanId, dto.requestReplacement === true);
  }

  @Get('weeding')
  async weeding(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @Query() query: WeedingQueryDto,
  ): Promise<WeedingCandidateDto[]> {
    return weedingCandidates(await this.tenantConnectionService.getTenantConnection(org), lib, query.years!, 200);
  }

  @Get('stocktakes')
  listStocktakes(@Param('orgId') org: string, @Param('libraryId') lib: string) {
    return this.stocktakes.list(org, lib);
  }

  @Post('stocktakes')
  startStocktake(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: StartStocktakeDto,
  ) {
    return this.stocktakes.start(org, lib, user.userId, dto.shelfId);
  }

  @Get('stocktakes/:id')
  getStocktake(@Param('orgId') org: string, @Param('libraryId') lib: string, @Param('id', uuid()) id: string) {
    return this.stocktakes.get(org, lib, id);
  }

  @Post('stocktakes/:id/scans')
  @HttpCode(HttpStatus.OK)
  scan(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuid()) id: string,
    @Body() dto: StocktakeScanDto,
  ) {
    return this.stocktakes.scan(org, lib, user.userId, id, dto);
  }

  @Post('stocktakes/:id/complete')
  @HttpCode(HttpStatus.OK)
  completeStocktake(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuid()) id: string,
    @Body() dto: CompleteStocktakeDto,
  ) {
    return this.stocktakes.complete(org, lib, user.userId, id, dto);
  }

  @Post('stocktakes/:id/cancel')
  @HttpCode(HttpStatus.OK)
  cancelStocktake(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuid()) id: string,
  ) {
    return this.stocktakes.cancel(org, lib, user.userId, id);
  }
}
