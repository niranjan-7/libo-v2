import {
  Controller,
  Get,
  Post,
  Put,
  Body,
  Param,
  Query,
  UseGuards,
  HttpCode,
  HttpStatus,
  ForbiddenException,
  ParseUUIDPipe,
} from '@nestjs/common';
import {
  CirculationPolicyDto,
  LoanDto,
  ReservationDto,
  CirculationDeskStatsResponse,
  OrgRole,
} from '@library/contracts';
import { can } from '../../common/auth/permissions';
import { CirculationPolicyService } from './circulation-policy.service';
import { LoansService } from './loans.service';
import { DeskUndoService } from './desk-undo.service';
import { ReservationsService } from './reservations.service';
import { CirculationOverviewService } from './circulation-overview.service';
import {
  CheckoutDto,
  ReturnDto,
  CreateReservationDto,
  ReadyForPickupDto,
  UpdateCirculationPolicyDto,
  LoansQueryDto,
  ReservationsQueryDto,
} from './dto/circulation.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { OrgRoleGuard } from '../../common/guards/org-role.guard';
import { LibraryAccessGuard } from '../../common/guards/library-access.guard';
import { RequireOrgRole } from '../../common/decorators/require-org-role.decorator';
import { RequireLibraryStaff } from '../../common/decorators/require-library-staff.decorator';
import { CurrentLibraryAccess, LibraryAccess } from '../../common/decorators/library-access.decorator';
import { CurrentUser, AuthenticatedUser } from '../../common/decorators/current-user.decorator';

@Controller('organizations/:orgId/libraries/:libraryId/circulation')
@UseGuards(JwtAuthGuard, OrgRoleGuard, LibraryAccessGuard)
export class CirculationController {
  constructor(
    private readonly policyService: CirculationPolicyService,
    private readonly loansService: LoansService,
    private readonly deskUndoService: DeskUndoService,
    private readonly reservationsService: ReservationsService,
    private readonly overviewService: CirculationOverviewService,
  ) {}

  /**
   * Walk-in or reservation checkout
   */
  @Post('checkout')
  @RequireLibraryStaff('CHECKOUT')
  async checkout(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CheckoutDto,
  ): Promise<LoanDto> {
    return this.loansService.checkout(orgId, libraryId, user.userId, dto);
  }

  /**
   * Return a physical copy
   */
  @Post('return')
  @RequireLibraryStaff('CHECK_IN')
  async returnCopy(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ReturnDto,
    @CurrentLibraryAccess() access: LibraryAccess,
  ) {
    const returned = await this.loansService.returnCopy(orgId, libraryId, user.userId, dto);
    // Offered only to those who may charge it.
    return can(access, 'FINES') ? returned : { ...returned, damageFee: undefined };
  }

  /** Take back a checkout made moments ago by the same staff member */
  @Post('loans/:loanId/undo-checkout')
  @RequireLibraryStaff('CHECKOUT')
  @HttpCode(HttpStatus.OK)
  async undoCheckout(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('loanId', new ParseUUIDPipe()) loanId: string,
  ): Promise<{ undone: boolean }> {
    return this.deskUndoService.undoCheckout(orgId, libraryId, user.userId, loanId);
  }

  /** Take back a return made moments ago by the same staff member */
  @Post('loans/:loanId/undo-return')
  @RequireLibraryStaff('CHECK_IN')
  @HttpCode(HttpStatus.OK)
  async undoReturn(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('loanId', new ParseUUIDPipe()) loanId: string,
  ): Promise<{ undone: boolean }> {
    return this.deskUndoService.undoReturn(orgId, libraryId, user.userId, loanId);
  }

  /**
   * Reader or staff reserves an edition
   */
  @Post('reservations')
  async createReservation(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateReservationDto,
    @CurrentLibraryAccess() access: LibraryAccess,
  ): Promise<ReservationDto> {
    // Only staff may place a hold on behalf of another reader.
    if (dto.readerUserId && dto.readerUserId !== user.userId && !can(access, 'CHECKOUT')) {
      throw new ForbiddenException('Access denied: You can only place holds for yourself');
    }
    return this.reservationsService.createReservation(orgId, libraryId, user.userId, dto);
  }

  /**
   * Staff confirms copy is physically placed and ready for reader pickup (starts 72h window)
   */
  @Post('reservations/:reservationId/ready-for-pickup')
  @RequireLibraryStaff('CHECK_IN', 'CHECKOUT')
  async markReadyForPickup(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('reservationId') reservationId: string,
    @Body() dto: ReadyForPickupDto,
  ): Promise<ReservationDto> {
    return this.reservationsService.markReadyForPickup(
      orgId,
      libraryId,
      user.userId,
      reservationId,
      dto,
    );
  }

  /**
   * Cancel an active reservation
   */
  @Post('reservations/:reservationId/cancel')
  async cancelReservation(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('reservationId') reservationId: string,
    @CurrentLibraryAccess() access: LibraryAccess,
  ): Promise<ReservationDto> {
    return this.reservationsService.cancelReservation(
      orgId,
      libraryId,
      user.userId,
      reservationId,
      can(access, 'CHECKOUT') ? undefined : user.userId,
    );
  }

  /**
   * Trigger expiry sweep of stale pickup-ready reservations
   */
  @Post('reservations/process-expiries')
  @RequireLibraryStaff()
  @HttpCode(HttpStatus.OK)
  async processExpiries(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
  ): Promise<{ expiredCount: number; reassignedCount: number }> {
    return this.reservationsService.processExpiries(orgId, libraryId);
  }

  /**
   * Renew a loan for a full loan period from today
   */
  @Post('loans/:loanId/extend')
  async extendLoan(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('loanId') loanId: string,
    @CurrentLibraryAccess() access: LibraryAccess,
  ): Promise<LoanDto> {
    return this.loansService.extendLoan(
      orgId,
      libraryId,
      user.userId,
      loanId,
      { asStaff: can(access, 'CHECKOUT') },
    );
  }

  /**
   * Query loans
   */
  @Get('loans')
  async getLoans(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
    @Query() query: LoansQueryDto,
    @CurrentUser() user: AuthenticatedUser,
    @CurrentLibraryAccess() access: LibraryAccess,
  ): Promise<{ items: LoanDto[]; total: number }> {
    // Readers only ever see their own loans; staff may query any reader.
    const effectiveQuery = can(access, 'CHECK_IN', 'CHECKOUT') ? query : { ...query, readerUserId: user.userId };
    return this.loansService.getLoans(orgId, libraryId, effectiveQuery);
  }

  /**
   * Query reservations
   */
  @Get('reservations')
  async getReservations(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
    @Query() query: ReservationsQueryDto,
    @CurrentUser() user: AuthenticatedUser,
    @CurrentLibraryAccess() access: LibraryAccess,
  ): Promise<{ items: ReservationDto[]; total: number }> {
    // Readers only ever see their own reservations; staff may query any reader.
    const effectiveQuery = can(access, 'CHECK_IN', 'CHECKOUT') ? query : { ...query, readerUserId: user.userId };
    return this.reservationsService.getReservations(orgId, libraryId, effectiveQuery);
  }

  /**
   * Get branch circulation policy
   */
  @Get('policy')
  async getPolicy(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
  ): Promise<CirculationPolicyDto> {
    return this.policyService.getCirculationPolicy(orgId, libraryId);
  }

  /**
   * Update branch circulation policy
   */
  @Put('policy')
  @RequireOrgRole(OrgRole.OWNER, OrgRole.ADMIN)
  async updatePolicy(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateCirculationPolicyDto,
  ): Promise<CirculationPolicyDto> {
    return this.policyService.updateCirculationPolicy(orgId, libraryId, user.userId, dto);
  }

  /**
   * Circulation desk summary stats
   */
  @Get('stats')
  @RequireLibraryStaff('CHECK_IN', 'CHECKOUT', 'REPORTS')
  async getStats(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
  ): Promise<CirculationDeskStatsResponse> {
    return this.overviewService.getCirculationStats(orgId, libraryId);
  }

  /**
   * Reader's current circulation overview (active loans and reservations)
   */
  @Get('my-circulation')
  async getMyCirculation(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.overviewService.getReaderCirculation(orgId, libraryId, user.userId);
  }
}
