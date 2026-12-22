import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Put, UseGuards } from '@nestjs/common';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequireLibraryStaff } from '../../common/decorators/require-library-staff.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { LibraryAccessGuard } from '../../common/guards/library-access.guard';
import { OrgRoleGuard } from '../../common/guards/org-role.guard';
import { AddChildDto, ChildHoldDto, ChildLimitsDto, LinkGuardianDto, OwnSignInDto } from './family.dto';
import { FamilyService } from './family.service';

const Id = (name: string) => Param(name, new ParseUUIDPipe());

/** A parent's own view: every route works only for the caller's own children. */
@Controller('organizations/:orgId/libraries/:libraryId/family')
@UseGuards(JwtAuthGuard, OrgRoleGuard, LibraryAccessGuard)
export class FamilyController {
  constructor(private readonly families: FamilyService) {}

  @Get()
  family(@Param('orgId') org: string, @Param('libraryId') lib: string, @CurrentUser() user: AuthenticatedUser) {
    return this.families.family(org, lib, user.userId);
  }

  /** Just the names, for choosing who something is for: the caller first */
  @Get('people')
  people(@Param('orgId') org: string, @Param('libraryId') lib: string, @CurrentUser() user: AuthenticatedUser) {
    return this.families.people(org, lib, user.userId);
  }

  @Post()
  addChild(@Param('orgId') org: string, @Param('libraryId') lib: string, @CurrentUser() user: AuthenticatedUser, @Body() dto: AddChildDto) {
    return this.families.addChild(org, lib, user.userId, dto);
  }

  @Put(':childId/limits')
  @HttpCode(HttpStatus.NO_CONTENT)
  saveLimits(
    @Param('orgId') org: string, @Param('libraryId') lib: string, @Id('childId') child: string,
    @CurrentUser() user: AuthenticatedUser, @Body() dto: ChildLimitsDto,
  ) {
    return this.families.saveLimits(org, lib, user.userId, child, dto);
  }

  @Post(':childId/card')
  @HttpCode(HttpStatus.NO_CONTENT)
  newCard(@Param('orgId') org: string, @Param('libraryId') lib: string, @Id('childId') child: string, @CurrentUser() user: AuthenticatedUser) {
    return this.families.newCard(org, lib, user.userId, child);
  }

  @Post(':childId/loans/:loanId/renew')
  @HttpCode(HttpStatus.OK)
  renew(
    @Param('orgId') org: string, @Param('libraryId') lib: string, @Id('childId') child: string, @Id('loanId') loan: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.families.renew(org, lib, user.userId, child, loan);
  }

  @Post(':childId/holds')
  placeHold(
    @Param('orgId') org: string, @Param('libraryId') lib: string, @Id('childId') child: string,
    @CurrentUser() user: AuthenticatedUser, @Body() dto: ChildHoldDto,
  ) {
    return this.families.placeHold(org, lib, user.userId, child, dto.editionId);
  }

  @Post(':childId/holds/:holdId/cancel')
  @HttpCode(HttpStatus.OK)
  cancelHold(
    @Param('orgId') org: string, @Param('libraryId') lib: string, @Id('childId') child: string, @Id('holdId') hold: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.families.cancelHold(org, lib, user.userId, child, hold);
  }

  @Post(':childId/fines/:fineId/pay')
  @HttpCode(HttpStatus.OK)
  payFine(
    @Param('orgId') org: string, @Param('libraryId') lib: string, @Id('childId') child: string, @Id('fineId') fine: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.families.payFine(org, lib, user.userId, child, fine);
  }

  @Get(':childId/data')
  childsData(@Param('orgId') org: string, @Id('childId') child: string, @CurrentUser() user: AuthenticatedUser) {
    return this.families.childsData(org, user.userId, child);
  }

  @Delete(':childId')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@Param('orgId') org: string, @Param('libraryId') lib: string, @Id('childId') child: string, @CurrentUser() user: AuthenticatedUser) {
    return this.families.remove(org, lib, user.userId, child);
  }
}

/** At the desk */
@Controller('organizations/:orgId/libraries/:libraryId/members/:userId')
@UseGuards(JwtAuthGuard, OrgRoleGuard, LibraryAccessGuard)
@RequireLibraryStaff('MEMBERS')
export class MemberFamilyController {
  constructor(private readonly families: FamilyService) {}

  @Get('family')
  family(@Param('orgId') org: string, @Param('libraryId') lib: string, @Id('userId') member: string) {
    return this.families.ofMember(org, lib, member);
  }

  @Post('guardian')
  @HttpCode(HttpStatus.NO_CONTENT)
  linkGuardian(
    @Param('orgId') org: string, @Param('libraryId') lib: string, @Id('userId') member: string,
    @CurrentUser() user: AuthenticatedUser, @Body() dto: LinkGuardianDto,
  ) {
    return this.families.linkGuardian(org, lib, user.userId, member, dto);
  }

  @Delete('guardian')
  @HttpCode(HttpStatus.NO_CONTENT)
  unlinkGuardian(@Param('orgId') org: string, @Param('libraryId') lib: string, @Id('userId') member: string, @CurrentUser() user: AuthenticatedUser) {
    return this.families.unlinkGuardian(org, lib, user.userId, member);
  }

  @Post('own-sign-in')
  @HttpCode(HttpStatus.OK)
  giveOwnSignIn(
    @Param('orgId') org: string, @Param('libraryId') lib: string, @Id('userId') member: string,
    @CurrentUser() user: AuthenticatedUser, @Body() dto: OwnSignInDto,
  ) {
    return this.families.giveOwnSignIn(org, lib, user.userId, member, dto.email);
  }
}
