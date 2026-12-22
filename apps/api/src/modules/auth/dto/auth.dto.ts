import { IsEmail, IsNotEmpty, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { Transform } from 'class-transformer';
import { RegisterRequest, LoginRequest } from '@library/contracts';

export class RegisterDto implements RegisterRequest {
  @IsEmail({}, { message: 'Please provide a valid email address' })
  @Transform(({ value }: { value: unknown }) => typeof value === 'string' ? value.trim().toLowerCase() : value)
  email!: string;

  @IsString()
  @MinLength(8, { message: 'Password must be at least 8 characters long' })
  password!: string;

  @IsString()
  @IsNotEmpty({ message: 'Display name is required' })
  @MinLength(2, { message: 'Display name must be at least 2 characters long' })
  @Transform(({ value }: { value: unknown }) => typeof value === 'string' ? value.trim() : value)
  displayName!: string;
}

export class LoginDto implements LoginRequest {
  @IsEmail({}, { message: 'Please provide a valid email address' })
  @Transform(({ value }: { value: unknown }) => typeof value === 'string' ? value.trim().toLowerCase() : value)
  email!: string;

  @IsString()
  @IsNotEmpty({ message: 'Password is required' })
  password!: string;
}

export class PasswordDto {
  @IsString()
  @IsNotEmpty({ message: 'Password is required' })
  @MaxLength(200)
  password!: string;
}

/** From the authenticator app, or a recovery code */
export class CodeDto {
  @IsString()
  @IsNotEmpty({ message: 'Enter the code' })
  @MaxLength(30)
  code!: string;
}

export class LoginCodeDto extends CodeDto {
  @IsString()
  @MaxLength(1000)
  challenge!: string;
}

export class PasswordAndCodeDto extends PasswordDto {
  @IsString()
  @IsNotEmpty({ message: 'Enter the code' })
  @MaxLength(30)
  code!: string;
}

/** The code is needed with two-step sign-in on */
export class ConfirmIdentityDto extends PasswordDto {
  @IsOptional()
  @IsString()
  @MaxLength(30)
  code?: string;
}

export class ChangePasswordDto extends ConfirmIdentityDto {
  @IsString()
  @MinLength(8, { message: 'Password must be at least 8 characters long' })
  @MaxLength(200)
  newPassword!: string;
}

export class ForgotPasswordDto {
  @IsEmail({}, { message: 'Please provide a valid email address' })
  @Transform(({ value }: { value: unknown }) => typeof value === 'string' ? value.trim().toLowerCase() : value)
  email!: string;
}

export class ResetPasswordDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  token!: string;

  @IsString()
  @MinLength(8, { message: 'Password must be at least 8 characters long' })
  @MaxLength(200)
  password!: string;
}
