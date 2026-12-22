import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { OrgMembershipEntity } from '../../database/control-plane/entities/org-membership.entity';
import { TenantConnectionModule } from '../tenant-connection/tenant-connection.module';
import { BookNotesController } from './book-notes.controller';
import { BookNotesService } from './book-notes.service';

@Module({
  imports: [TypeOrmModule.forFeature([OrgMembershipEntity]), TenantConnectionModule],
  controllers: [BookNotesController],
  providers: [BookNotesService],
})
export class BookNotesModule {}
