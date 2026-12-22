import { Controller, Get, HttpCode, HttpStatus, Param, Post, UseGuards } from '@nestjs/common';
import { LibraryCardDto, LibraryCardLookupDto } from '@library/contracts';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { OrgRoleGuard } from '../../common/guards/org-role.guard';
import { LibraryAccessGuard } from '../../common/guards/library-access.guard';
import { can } from '../../common/auth/permissions';
import { CurrentLibraryAccess, LibraryAccess } from '../../common/decorators/library-access.decorator';
import { RequireLibraryStaff } from '../../common/decorators/require-library-staff.decorator';
import { CurrentUser, AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { LibraryCardService } from './library-card.service';

@Controller('organizations/:orgId/libraries/:libraryId/card')
@UseGuards(JwtAuthGuard, OrgRoleGuard, LibraryAccessGuard)
export class LibraryCardController {
  constructor(private readonly cards: LibraryCardService) {}

  /** The signed-in member's card for this library. */
  @Get('me')
  getMyCard(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<LibraryCardDto> {
    return this.cards.getMyCard(orgId, libraryId, user.userId);
  }

  /** Replace a lost card: issues a new number and retires the old one. */
  @Post('me/reissue')
  @HttpCode(HttpStatus.OK)
  reissueMyCard(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<LibraryCardDto> {
    return this.cards.reissueMyCard(orgId, libraryId, user.userId);
  }

  /** Circulation desk: who holds this card, and their loans, holds, wallet and fines here. */
  @Get('lookup/:cardNumber')
  @RequireLibraryStaff('CHECKOUT', 'FINES', 'MEMBERS')
  lookup(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
    @Param('cardNumber') cardNumber: string,
    @CurrentLibraryAccess() access: LibraryAccess,
  ): Promise<LibraryCardLookupDto> {
    return this.cards.lookup(orgId, libraryId, cardNumber, { showEmail: can(access, 'MEMBERS') });
  }
}
