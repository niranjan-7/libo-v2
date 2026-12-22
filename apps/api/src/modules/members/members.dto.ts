import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsEmail, IsNotEmpty, IsOptional, IsString, Matches, MaxLength, MinLength, ValidateNested,
} from 'class-validator';
import { MemberImportRequest, MemberImportRow } from '@library/contracts';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class MemberImportRowDto implements MemberImportRow {
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  name!: string;

  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  @IsEmail()
  @MaxLength(255)
  email!: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(30)
  cardNumber?: string;
}

export class MemberImportDto implements MemberImportRequest {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => MemberImportRowDto)
  rows!: MemberImportRowDto[];

  @IsBoolean()
  sendEmails!: boolean;
}

export class FirstSignInTokenDto {
  @Matches(/^[0-9a-f]{64}$/, { message: "That link isn't complete. Copy all of it." })
  token!: string;
}

export class FirstSignInDto extends FirstSignInTokenDto {
  @IsString()
  @IsNotEmpty()
  @MinLength(8, { message: 'Password must be at least 8 characters long' })
  @MaxLength(200)
  password!: string;
}
