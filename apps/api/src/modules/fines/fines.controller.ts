import {
  Controller,
  Get,
  Post,
  Body,
  Param,
  ParseUUIDPipe,
  Query,
  Req,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { FinesService } from './fines.service';
import {
  FinesQueryDto,
  CreateManualFineDto,
  PayFineDto,
  WaiveFineDto,
  WaiveFinesDto,
  UndoWaiveDto,
} from './dto/fines.dto';
import {
  FineDto,
  GenerateOverdueFinesResponse,
  WaiveFinesResponse,
  OrgRole,
} from '@library/contracts';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { OrgRoleGuard } from '../../common/guards/org-role.guard';
import { LibraryAccessGuard } from '../../common/guards/library-access.guard';
import { can } from '../../common/auth/permissions';
import { CurrentLibraryAccess, LibraryAccess } from '../../common/decorators/library-access.decorator';
import { RequireAdminOr, RequireLibraryStaff } from '../../common/decorators/require-library-staff.decorator';
import { RequireOrgRole } from '../../common/decorators/require-org-role.decorator';
import { CurrentUser, AuthenticatedUser } from '../../common/decorators/current-user.decorator';

@Controller('organizations/:orgId/libraries/:libraryId/fines')
@UseGuards(JwtAuthGuard, OrgRoleGuard, LibraryAccessGuard)
export class FinesController {
  constructor(private readonly finesService: FinesService) {}

  /**
   * Queries branch fines (readers see their own, staff see all)
   */
  @Get()
  async getFines(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Req() req: any,
    @Query() query: FinesQueryDto,
  ): Promise<{ items: FineDto[]; total: number; totalOutstanding: number }> {
    // Readers only see their own fines; library staff may look up any reader.
    const isStaff = can(req.libraryAccess, 'FINES');
    const effectiveQuery = isStaff
      ? query
      : { ...query, readerUserId: user.userId };

    return this.finesService.getFines(orgId, libraryId, effectiveQuery);
  }

  /**
   * Staff assesses a manual fine (e.g. Damage fee, lost book)
   */
  @Post()
  @RequireAdminOr('FINES')
  async createManualFine(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateManualFineDto,
  ): Promise<FineDto> {
    return this.finesService.createManualFine(orgId, libraryId, user.userId, dto);
  }

  /** Desk staff charge the library's set damage fee for a book that came back worse */
  @Post('damage/:loanId')
  @RequireLibraryStaff('FINES')
  async chargeDamageFee(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
    @Param('loanId', new ParseUUIDPipe()) loanId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<FineDto> {
    return this.finesService.chargeDamageFee(orgId, libraryId, user.userId, loanId);
  }

  /**
   * Generates overdue fines for loans past their due date
   */
  @Post('generate-overdue')
  @RequireOrgRole(OrgRole.OWNER, OrgRole.ADMIN)
  @HttpCode(HttpStatus.OK)
  async generateOverdueFines(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
  ): Promise<GenerateOverdueFinesResponse> {
    return this.finesService.generateOverdueFines(orgId, libraryId);
  }

  /**
   * Reader or staff settles an outstanding fine using reader wallet balance
   */
  @Post(':fineId/pay')
  @HttpCode(HttpStatus.OK)
  async payFine(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
    @Param('fineId') fineId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: PayFineDto,
  ): Promise<{ fine: FineDto; newWalletBalance: number }> {
    return this.finesService.payFine(orgId, libraryId, user.userId, fineId, dto);
  }

  /** Waives up to 200 fines for one reason */
  @Post('batch-waive')
  @RequireAdminOr('FINES')
  @HttpCode(HttpStatus.OK)
  async waiveFines(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: WaiveFinesDto,
    @CurrentLibraryAccess() access: LibraryAccess,
  ): Promise<WaiveFinesResponse> {
    return this.finesService.waiveFines(orgId, libraryId, user.userId, dto, access.role === 'ADMIN');
  }

  /** Takes back waivers made moments ago by the same person */
  @Post('undo-waive')
  @RequireAdminOr('FINES')
  @HttpCode(HttpStatus.OK)
  async undoWaive(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UndoWaiveDto,
  ): Promise<{ undone: boolean }> {
    return this.finesService.undoWaive(orgId, libraryId, user.userId, dto.fineIds);
  }

  /**
   * Staff waives a fine liability (requires reason, records audit trail)
   */
  @Post(':fineId/waive')
  @RequireAdminOr('FINES')
  @HttpCode(HttpStatus.OK)
  async waiveFine(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
    @Param('fineId') fineId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: WaiveFineDto,
    @CurrentLibraryAccess() access: LibraryAccess,
  ): Promise<FineDto> {
    return this.finesService.waiveFine(orgId, libraryId, user.userId, fineId, dto, access.role === 'ADMIN');
  }
}
