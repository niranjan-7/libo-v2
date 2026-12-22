import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsBoolean, IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { SendFeedbackRequest } from '@library/contracts';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequireLibraryStaff } from '../../common/decorators/require-library-staff.decorator';
import { AuthRateLimitGuard, SensitiveRateLimit } from '../../common/guards/auth-rate-limit.guard';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { LibraryAccessGuard } from '../../common/guards/library-access.guard';
import { OrgRoleGuard } from '../../common/guards/org-role.guard';
import { FeedbackService } from './feedback.service';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class SendFeedbackDto implements SendFeedbackRequest {
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  body!: string;

  @IsBoolean()
  anonymous!: boolean;
}

export class ReplyDto {
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  reply!: string;
}

export class FeedbackDoneDto {
  @IsBoolean()
  done!: boolean;
}

@Controller('organizations/:orgId/libraries/:libraryId/feedback')
@UseGuards(JwtAuthGuard, OrgRoleGuard, LibraryAccessGuard)
export class FeedbackController {
  constructor(private readonly feedback: FeedbackService) {}

  @Post()
  @UseGuards(AuthRateLimitGuard)
  @SensitiveRateLimit()
  @HttpCode(HttpStatus.NO_CONTENT)
  send(@Param('orgId') org: string, @Param('libraryId') lib: string, @CurrentUser() user: AuthenticatedUser, @Body() dto: SendFeedbackDto) {
    return this.feedback.send(org, lib, dto.anonymous ? null : user.userId, dto.body);
  }

  /** What the signed-in reader sent under their name, with the answers */
  @Get('mine')
  mine(@Param('orgId') org: string, @Param('libraryId') lib: string, @CurrentUser() user: AuthenticatedUser) {
    return this.feedback.mine(org, lib, user.userId);
  }

  @Get()
  @RequireLibraryStaff()
  list(@Param('orgId') org: string, @Param('libraryId') lib: string) {
    return this.feedback.list(org, lib);
  }

  @Post(':feedbackId/reply')
  @RequireLibraryStaff()
  @HttpCode(HttpStatus.NO_CONTENT)
  reply(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @Param('feedbackId', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ReplyDto,
  ) {
    return this.feedback.reply(org, lib, user.userId, id, dto.reply);
  }

  @Post(':feedbackId/done')
  @RequireLibraryStaff()
  @HttpCode(HttpStatus.NO_CONTENT)
  setDone(
    @Param('orgId') org: string,
    @Param('libraryId') lib: string,
    @Param('feedbackId', new ParseUUIDPipe()) id: string,
    @Body() dto: FeedbackDoneDto,
  ) {
    return this.feedback.setDone(org, lib, id, dto.done);
  }
}
