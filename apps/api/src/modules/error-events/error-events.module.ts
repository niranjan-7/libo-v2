import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { OrgMembershipEntity } from '../../database/control-plane/entities/org-membership.entity';
import { ErrorEventsService } from './error-events.service';
import { ClientErrorsController, ErrorEventsController } from './error-events.controller';

@Module({
  imports: [TypeOrmModule.forFeature([OrgMembershipEntity])],
  providers: [ErrorEventsService],
  controllers: [ClientErrorsController, ErrorEventsController],
  exports: [ErrorEventsService],
})
export class ErrorEventsModule {}
