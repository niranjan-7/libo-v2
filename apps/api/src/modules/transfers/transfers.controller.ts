import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequireLibraryStaff } from '../../common/decorators/require-library-staff.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { LibraryAccessGuard } from '../../common/guards/library-access.guard';
import { OrgRoleGuard } from '../../common/guards/org-role.guard';
import {
  AvailabilityQueryDto,
  CancelTransferDto,
  ReceiveTransferDto,
  RequestTransferDto,
  SendCopyDto,
  SendHereDto,
  SendTransferDto,
  TransfersQueryDto,
} from './transfers.dto';
import { TransfersService } from './transfers.service';

/** Staff only, always acting for the library in the address. */
@Controller('organizations/:orgId/libraries/:libraryId/transfers')
@UseGuards(JwtAuthGuard, OrgRoleGuard, LibraryAccessGuard)
@RequireLibraryStaff('CATALOG')
export class TransfersController {
  constructor(private readonly transfers: TransfersService) {}

  @Get()
  list(@Param('orgId') org: string, @Param('libraryId') lib: string, @Query() query: TransfersQueryDto) {
    return this.transfers.list(org, lib, query.show ?? 'open');
  }

  @Get('availability')
  availability(@Param('orgId') org: string, @Param('libraryId') lib: string, @Query() query: AvailabilityQueryDto) {
    return this.transfers.availability(org, lib, query);
  }

  @Post()
  request(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: RequestTransferDto,
  ) {
    return this.transfers.request(org, lib, user.userId, dto);
  }

  @Post('send')
  sendCopy(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: SendCopyDto,
  ) {
    return this.transfers.sendCopy(org, lib, user.userId, dto);
  }

  @Post(':id/send')
  @HttpCode(HttpStatus.OK)
  send(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() { barcode }: SendTransferDto,
  ) {
    return this.transfers.send(org, lib, user.userId, id, barcode);
  }

  @Post(':id/receive')
  @HttpCode(HttpStatus.OK)
  receive(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReceiveTransferDto,
  ) {
    return this.transfers.receive(org, lib, user.userId, id, dto);
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  cancel(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() { reason }: CancelTransferDto,
  ) {
    return this.transfers.cancel(org, lib, user.userId, id, reason);
  }
}

/** For readers, on a book's page */
@Controller('organizations/:orgId/libraries/:libraryId/catalog/:bookId/branches')
@UseGuards(JwtAuthGuard, OrgRoleGuard, LibraryAccessGuard)
export class BranchCopiesController {
  constructor(private readonly transfersService: TransfersService) {}

  @Get()
  branches(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
    @Param('bookId', new ParseUUIDPipe()) bookId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.transfersService.branchesWith(orgId, libraryId, user.userId, bookId);
  }

  /** A hold here, on a copy the other branch is asked to send */
  @Post(':branchId/send-here')
  sendHere(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
    @Param('branchId', new ParseUUIDPipe()) branchId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: SendHereDto,
  ) {
    return this.transfersService.sendHere(orgId, libraryId, user.userId, branchId, dto.editionId);
  }
}
