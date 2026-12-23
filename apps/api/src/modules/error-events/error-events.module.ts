import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { OrgMembershipEntity } from '../../database/control-plane/entities/org-membership.entity';
import { EmailModule } from '../email/email.module';
import { ErrorEventsService } from './error-events.service';
import { ErrorSummaryService } from './error-summary.service';
import { ClientErrorsController, ErrorEventsController } from './error-events.controller';

@Module({
  imports: [TypeOrmModule.forFeature([OrgMembershipEntity]), EmailModule],
  providers: [ErrorEventsService, ErrorSummaryService],
  controllers: [ClientErrorsController, ErrorEventsController],
  exports: [ErrorEventsService, ErrorSummaryService],
})
export class ErrorEventsModule {}
