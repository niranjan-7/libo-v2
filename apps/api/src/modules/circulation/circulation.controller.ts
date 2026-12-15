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
} from '@nestjs/common';
import {
  CirculationPolicyDto,
  LoanDto,
  ReservationDto,
  CirculationDeskStatsResponse,
  OrgRole,
} from '@library/contracts';
import { CirculationService } from './circulation.service';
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
  constructor(private readonly circulationService: CirculationService) {}

  /**
   * Walk-in or reservation checkout
   */
  @Post('checkout')
  @RequireLibraryStaff()
  async checkout(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CheckoutDto,
  ): Promise<LoanDto> {
    return this.circulationService.checkout(orgId, libraryId, user.userId, dto);
  }

  /**
   * Return a physical copy
   */
  @Post('return')
  @RequireLibraryStaff()
  async returnCopy(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ReturnDto,
  ) {
    return this.circulationService.returnCopy(orgId, libraryId, user.userId, dto);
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
    if (dto.readerUserId && dto.readerUserId !== user.userId && !access.isStaff) {
      throw new ForbiddenException('Access denied: You can only place holds for yourself');
    }
    return this.circulationService.createReservation(orgId, libraryId, user.userId, dto);
  }

  /**
   * Staff confirms copy is physically placed and ready for reader pickup (starts 72h window)
   */
  @Post('reservations/:reservationId/ready-for-pickup')
  @RequireLibraryStaff()
  async markReadyForPickup(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('reservationId') reservationId: string,
    @Body() dto: ReadyForPickupDto,
  ): Promise<ReservationDto> {
    return this.circulationService.markReadyForPickup(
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
    return this.circulationService.cancelReservation(
      orgId,
      libraryId,
      user.userId,
      reservationId,
      access.isStaff ? undefined : user.userId,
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
    return this.circulationService.processExpiries(orgId, libraryId);
  }

  /**
   * Extend an active loan
   */
  @Post('loans/:loanId/extend')
  async extendLoan(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('loanId') loanId: string,
    @CurrentLibraryAccess() access: LibraryAccess,
  ): Promise<LoanDto> {
    return this.circulationService.extendLoan(
      orgId,
      libraryId,
      user.userId,
      loanId,
      access.isStaff ? undefined : user.userId,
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
    const effectiveQuery = access.isStaff ? query : { ...query, readerUserId: user.userId };
    return this.circulationService.getLoans(orgId, libraryId, effectiveQuery);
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
    const effectiveQuery = access.isStaff ? query : { ...query, readerUserId: user.userId };
    return this.circulationService.getReservations(orgId, libraryId, effectiveQuery);
  }

  /**
   * Get branch circulation policy
   */
  @Get('policy')
  async getPolicy(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
  ): Promise<CirculationPolicyDto> {
    return this.circulationService.getCirculationPolicy(orgId, libraryId);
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
    return this.circulationService.updateCirculationPolicy(orgId, libraryId, user.userId, dto);
  }

  /**
   * Circulation desk summary stats
   */
  @Get('stats')
  @RequireLibraryStaff()
  async getStats(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
  ): Promise<CirculationDeskStatsResponse> {
    return this.circulationService.getCirculationStats(orgId, libraryId);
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
    return this.circulationService.getReaderCirculation(orgId, libraryId, user.userId);
  }
}
