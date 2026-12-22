import { Injectable, ConflictException, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcryptjs';
import * as jwt from 'jsonwebtoken';
import { AuthResponse, LoginResponse, OrgRole, UserDto } from '@library/contracts';
import { UserEntity } from '../../database/control-plane/entities/user.entity';
import { OrgMembershipEntity } from '../../database/control-plane/entities/org-membership.entity';
import { openSession, signSessionToken } from '../../common/auth/sessions';
import { isStaffTwoFactorRequired } from '../../config/env.validation';
import { RegisterDto, LoginDto } from './dto/auth.dto';
import { hashPassword } from './password.service';

@Injectable()
export class AuthService {
  constructor(
    @InjectRepository(UserEntity)
    private readonly userRepo: Repository<UserEntity>,
    @InjectRepository(OrgMembershipEntity)
    private readonly membershipRepo: Repository<OrgMembershipEntity>,
    private readonly configService: ConfigService,
  ) {}

  async register(dto: RegisterDto, userAgent?: string): Promise<AuthResponse> {
    const existing = await this.userRepo.findOne({ where: { email: dto.email } });
    if (existing) {
      if (existing.status === 'INVITED') {
        throw new ConflictException('Your library has already made an account for this address. Use the link it gave you, or ask for a new one.');
      }
      throw new ConflictException('A user with this email address already exists');
    }

    const passwordHash = await hashPassword(dto.password);
    const user = this.userRepo.create({
      email: dto.email,
      display_name: dto.displayName,
      password_hash: passwordHash,
      status: 'ACTIVE',
    });

    const savedUser = await this.userRepo.save(user);
    return this.signIn(savedUser.user_id, userAgent);
  }

  /** With two-step sign-in on, the password only gets a challenge to answer with a code. */
  async login(dto: LoginDto, userAgent?: string): Promise<LoginResponse> {
    const user = await this.userRepo.findOne({ where: { email: dto.email } });
    if (!user) {
      throw new UnauthorizedException('Invalid email or password');
    }

    const isValid = await bcrypt.compare(dto.password, user.password_hash);
    if (!isValid) {
      throw new UnauthorizedException('Invalid email or password');
    }

    if (user.status !== 'ACTIVE') {
      throw new UnauthorizedException('User account is suspended or inactive');
    }

    if (await this.hasTwoFactor(user.user_id)) {
      return { challenge: jwt.sign({ twoFactor: user.user_id }, this.secret, { expiresIn: '10m' }) };
    }
    return this.signIn(user.user_id, userAgent);
  }

  /** Whose code a challenge from `login` is waiting for. */
  readChallenge(challenge: string): string {
    try {
      const { twoFactor } = jwt.verify(challenge, this.secret, { algorithms: ['HS256'] }) as { twoFactor?: string };
      if (twoFactor) return twoFactor;
    } catch {
      // Falls through to the same answer
    }
    throw new UnauthorizedException('That took too long. Enter your email and password again.');
  }

  /** Opens a session for someone who has proved who they are. */
  async signIn(userId: string, userAgent?: string): Promise<AuthResponse> {
    const user = await this.userRepo.findOne({ where: { user_id: userId, status: 'ACTIVE' } });
    if (!user) throw new UnauthorizedException('User account is suspended or inactive');
    const { sessionId } = await openSession(this.userRepo.manager, { userId, email: user.email }, userAgent, this.secret);
    return this.getMe(userId, sessionId);
  }

  /** Before something a borrowed, signed-in device shouldn't be enough for. */
  async confirmPassword(userId: string, password: string): Promise<void> {
    const user = await this.userRepo.findOne({ where: { user_id: userId } });
    if (!user || !(await bcrypt.compare(password, user.password_hash))) {
      throw new ForbiddenException("That password isn't right.");
    }
  }

  /** Whether this user has to use two-step sign-in: owners and admins, where the server asks for it. */
  async needsTwoFactor(userId: string): Promise<boolean> {
    if (!isStaffTwoFactorRequired(this.configService)) return false;
    const memberships = await this.membershipRepo.find({ where: { user_id: userId, status: 'ACTIVE' } });
    return memberships.some((m) => m.role === OrgRole.OWNER || m.role === OrgRole.ADMIN);
  }

  async hasTwoFactor(userId: string): Promise<boolean> {
    const rows = await this.userRepo.manager.query(
      `SELECT 1 FROM "user_two_factor" WHERE "user_id" = $1 AND "enabled_at" IS NOT NULL`,
      [userId],
    );
    return rows.length > 0;
  }

  async getMe(userId: string, sessionId: string): Promise<AuthResponse> {
    const user = await this.userRepo.findOne({ where: { user_id: userId } });
    if (!user) {
      throw new UnauthorizedException('User account not found');
    }

    const [organizations, needed, enabled] = await Promise.all([
      this.getUserOrganizations(userId),
      this.needsTwoFactor(userId),
      this.hasTwoFactor(userId),
    ]);
    return {
      user: this.mapToUserDto(user),
      token: signSessionToken({ userId, email: user.email, sessionId }, this.secret),
      organizations,
      mustSetUpTwoFactor: needed && !enabled,
    };
  }

  private get secret(): string {
    return this.configService.getOrThrow<string>('JWT_SECRET');
  }

  private async getUserOrganizations(userId: string): Promise<AuthResponse['organizations']> {
    const memberships = await this.membershipRepo.find({
      where: { user_id: userId },
      relations: ['organization'],
    });

    return memberships
      .filter((m) => m.organization != null)
      .map((m) => ({
        organization: {
          organizationId: m.organization!.organization_id,
          name: m.organization!.name,
          slug: m.organization!.slug,
          status: m.organization!.status,
          createdAt: m.organization!.created_at.toISOString(),
        },
        role: m.role,
      }));
  }

  private mapToUserDto(user: UserEntity): UserDto {
    return {
      userId: user.user_id,
      email: user.email,
      displayName: user.display_name,
      status: user.status,
      createdAt: user.created_at.toISOString(),
    };
  }
}
