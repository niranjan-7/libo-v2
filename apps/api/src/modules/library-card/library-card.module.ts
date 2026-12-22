import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { OrgMembershipEntity } from '../../database/control-plane/entities/org-membership.entity';
import { UserEntity } from '../../database/control-plane/entities/user.entity';
import { TenantConnectionModule } from '../tenant-connection/tenant-connection.module';
import { CirculationModule } from '../circulation/circulation.module';
import { WalletModule } from '../wallet/wallet.module';
import { FinesModule } from '../fines/fines.module';
import { AuditModule } from '../audit/audit.module';
import { LibraryCardService } from './library-card.service';
import { LibraryCardController } from './library-card.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([OrgMembershipEntity, UserEntity]),
    TenantConnectionModule,
    CirculationModule,
    WalletModule,
    FinesModule,
    AuditModule,
  ],
  providers: [LibraryCardService],
  controllers: [LibraryCardController],
  exports: [LibraryCardService],
})
export class LibraryCardModule {}
