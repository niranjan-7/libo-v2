import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequireLibraryStaff } from '../../common/decorators/require-library-staff.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { LibraryAccessGuard } from '../../common/guards/library-access.guard';
import { OrgRoleGuard } from '../../common/guards/org-role.guard';
import { DecideDonationDto, OfferDonationDto } from './donations.dto';
import { DonationsService } from './donations.service';

@Controller('organizations/:orgId/libraries/:libraryId/donations')
@UseGuards(JwtAuthGuard, OrgRoleGuard, LibraryAccessGuard)
export class DonationsController {
  constructor(private readonly donations: DonationsService) {}

  @Get('mine')
  mine(@Param('orgId') org: string, @Param('libraryId') lib: string, @CurrentUser() user: AuthenticatedUser) {
    return this.donations.mine(org, lib, user.userId);
  }

  @Post()
  @HttpCode(HttpStatus.NO_CONTENT)
  offer(@Param('orgId') org: string, @Param('libraryId') lib: string, @CurrentUser() user: AuthenticatedUser, @Body() dto: OfferDonationDto) {
    return this.donations.offer(org, lib, user.userId, dto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  takeBack(@Param('orgId') org: string, @Param('libraryId') lib: string, @Param('id', new ParseUUIDPipe()) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.donations.takeBack(org, lib, user.userId, id);
  }

  @Get()
  @RequireLibraryStaff('CATALOG')
  all(@Param('orgId') org: string, @Param('libraryId') lib: string) {
    return this.donations.forStaff(org, lib);
  }

  @Post(':id/decide')
  @RequireLibraryStaff('CATALOG')
  @HttpCode(HttpStatus.NO_CONTENT)
  decide(@Param('orgId') org: string, @Param('libraryId') lib: string, @Param('id', new ParseUUIDPipe()) id: string, @CurrentUser() user: AuthenticatedUser, @Body() dto: DecideDonationDto) {
    return this.donations.decide(org, lib, user.userId, id, dto);
  }
}
