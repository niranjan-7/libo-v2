import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { UserEntity } from '../../database/control-plane/entities/user.entity';
import { OrgMembershipEntity } from '../../database/control-plane/entities/org-membership.entity';
import { OrganizationEntity } from '../../database/control-plane/entities/organization.entity';
import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import { PasswordService } from './password.service';
import { TwoFactorService } from './two-factor.service';
import { EmailModule } from '../email/email.module';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';

@Module({
  imports: [TypeOrmModule.forFeature([UserEntity, OrgMembershipEntity, OrganizationEntity]), EmailModule],
  providers: [AuthService, PasswordService, TwoFactorService, JwtAuthGuard],
  controllers: [AuthController],
  exports: [AuthService, TwoFactorService, JwtAuthGuard],
})
export class AuthModule {}
