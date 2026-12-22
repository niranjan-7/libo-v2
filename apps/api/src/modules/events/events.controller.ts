import {
  BadRequestException, Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Put, Query, UseGuards,
} from '@nestjs/common';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentLibraryAccess, LibraryAccess } from '../../common/decorators/library-access.decorator';
import { RequireLibraryStaff } from '../../common/decorators/require-library-staff.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { LibraryAccessGuard } from '../../common/guards/library-access.guard';
import { OrgRoleGuard } from '../../common/guards/org-role.guard';
import { CancelEventDto, CreateEventDto, EventCheckInRequestDto, EventSignupDto, UpdateEventDto } from './events.dto';
import { EventsService } from './events.service';

const Id = (name = 'id') => Param(name, new ParseUUIDPipe());

@Controller('organizations/:orgId/libraries/:libraryId/events')
@UseGuards(JwtAuthGuard, OrgRoleGuard, LibraryAccessGuard)
export class EventsController {
  constructor(private readonly events: EventsService) {}

  @Get()
  coming(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @CurrentUser() user: AuthenticatedUser,
    @CurrentLibraryAccess() access: LibraryAccess,
  ) {
    return this.events.coming(org, lib, user.userId, access.isStaff);
  }

  @Get('past')
  @RequireLibraryStaff()
  past(@Param('orgId') org: string, @Param('libraryId') lib: string) {
    return this.events.past(org, lib);
  }

  @Post()
  @RequireLibraryStaff()
  create(@Param('orgId') org: string, @Param('libraryId') lib: string, @CurrentUser() user: AuthenticatedUser, @Body() dto: CreateEventDto) {
    return this.events.create(org, lib, user.userId, dto);
  }

  @Put(':id')
  @RequireLibraryStaff()
  @HttpCode(HttpStatus.NO_CONTENT)
  update(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @Id() id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateEventDto,
  ) {
    return this.events.update(org, lib, user.userId, id, dto);
  }

  @Post(':id/cancel')
  @RequireLibraryStaff()
  @HttpCode(HttpStatus.NO_CONTENT)
  cancel(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @Id() id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CancelEventDto,
  ) {
    return this.events.cancel(org, lib, user.userId, id, dto.laterToo);
  }

  @Post(':id/signups')
  @HttpCode(HttpStatus.OK)
  signUp(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @Id() id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: EventSignupDto,
  ) {
    return this.events.signUp(org, lib, user.userId, id, dto.userId, dto.laterToo);
  }

  @Delete(':id/signups/:userId')
  @HttpCode(HttpStatus.NO_CONTENT)
  withdraw(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @Id() id: string,
    @Id('userId') userId: string,
    @Query('laterToo') laterToo: string | undefined,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.events.withdraw(org, lib, user.userId, id, userId, laterToo === 'true');
  }

  @Get(':id/attendees')
  @RequireLibraryStaff()
  attendees(@Param('orgId') org: string, @Param('libraryId') lib: string, @Id() id: string) {
    return this.events.attendees(org, lib, id);
  }

  @Post(':id/check-ins')
  @RequireLibraryStaff()
  @HttpCode(HttpStatus.OK)
  checkIn(@Param('orgId') org: string, @Param('libraryId') lib: string, @Id() id: string, @Body() dto: EventCheckInRequestDto) {
    if (!dto.userId === !dto.cardNumber) throw new BadRequestException('Scan a card, or choose someone from the list.');
    return this.events.checkIn(org, lib, id, dto);
  }

  @Delete(':id/check-ins/:userId')
  @RequireLibraryStaff()
  @HttpCode(HttpStatus.NO_CONTENT)
  undoCheckIn(@Param('orgId') org: string, @Param('libraryId') lib: string, @Id() id: string, @Id('userId') userId: string) {
    return this.events.undoCheckIn(org, lib, id, userId);
  }
}
