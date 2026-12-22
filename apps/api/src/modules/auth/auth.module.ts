import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { UserEntity } from '../../database/control-plane/entities/user.entity';
import { OrgMembershipEntity } from '../../database/control-plane/entities/org-membership.entity';
import { OrganizationEntity } from '../../database/control-plane/entities/organization.entity';
import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import { TwoFactorService } from './two-factor.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';

@Module({
  imports: [TypeOrmModule.forFeature([UserEntity, OrgMembershipEntity, OrganizationEntity])],
  providers: [AuthService, TwoFactorService, JwtAuthGuard],
  controllers: [AuthController],
  exports: [AuthService, TwoFactorService, JwtAuthGuard],
})
export class AuthModule {}
