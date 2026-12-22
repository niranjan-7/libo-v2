import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentLibraryAccess, LibraryAccess } from '../../common/decorators/library-access.decorator';
import { RequireLibraryStaff } from '../../common/decorators/require-library-staff.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { LibraryAccessGuard } from '../../common/guards/library-access.guard';
import { OrgRoleGuard } from '../../common/guards/org-role.guard';
import { SaveShiftDto, ShiftPersonAnswerDto } from './shifts.dto';
import { ShiftsService } from './shifts.service';

const Id = (name: string) => Param(name, new ParseUUIDPipe());

@Controller('organizations/:orgId/libraries/:libraryId/shifts')
@UseGuards(JwtAuthGuard, OrgRoleGuard, LibraryAccessGuard)
export class ShiftsController {
  constructor(private readonly shifts: ShiftsService) {}

  @Get()
  list(@Param('orgId') org: string, @Param('libraryId') lib: string, @CurrentUser() user: AuthenticatedUser, @CurrentLibraryAccess() access: LibraryAccess) {
    return this.shifts.list(org, lib, user.userId, access.isStaff);
  }

  @Get('volunteers')
  @RequireLibraryStaff()
  volunteers(@Param('orgId') org: string, @Param('libraryId') lib: string) {
    return this.shifts.volunteers(org, lib);
  }

  @Post()
  @RequireLibraryStaff()
  create(@Param('orgId') org: string, @Param('libraryId') lib: string, @CurrentUser() user: AuthenticatedUser, @Body() dto: SaveShiftDto) {
    return this.shifts.create(org, lib, user.userId, dto);
  }

  @Post(':shiftId/cancel')
  @RequireLibraryStaff()
  @HttpCode(HttpStatus.NO_CONTENT)
  cancel(@Param('orgId') org: string, @Param('libraryId') lib: string, @Id('shiftId') shift: string, @CurrentUser() user: AuthenticatedUser) {
    return this.shifts.cancel(org, lib, user.userId, shift);
  }

  @Post(':shiftId/signup')
  @HttpCode(HttpStatus.NO_CONTENT)
  ask(@Param('orgId') org: string, @Param('libraryId') lib: string, @Id('shiftId') shift: string, @CurrentUser() user: AuthenticatedUser) {
    return this.shifts.ask(org, lib, user.userId, shift);
  }

  @Delete(':shiftId/signup')
  @HttpCode(HttpStatus.NO_CONTENT)
  withdraw(@Param('orgId') org: string, @Param('libraryId') lib: string, @Id('shiftId') shift: string, @CurrentUser() user: AuthenticatedUser) {
    return this.shifts.withdraw(org, lib, user.userId, shift);
  }

  @Post(':shiftId/people/:userId')
  @RequireLibraryStaff()
  @HttpCode(HttpStatus.NO_CONTENT)
  answer(
    @Param('orgId') org: string, @Param('libraryId') lib: string, @Id('shiftId') shift: string, @Id('userId') person: string,
    @CurrentUser() user: AuthenticatedUser, @Body() dto: ShiftPersonAnswerDto,
  ) {
    return this.shifts.answer(org, lib, user.userId, shift, person, dto);
  }
}
