import { IsIn, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { ClientErrorReport } from '@library/contracts';

export class ClientErrorReportDto implements ClientErrorReport {
  @IsIn(['error', 'unhandledrejection', 'react'])
  kind!: 'error' | 'unhandledrejection' | 'react';

  @IsOptional() @IsString() @MaxLength(200)
  name?: string;

  @IsString() @MaxLength(2000)
  message!: string;

  @IsOptional() @IsString() @MaxLength(10000)
  stack?: string;

  @IsOptional() @IsString() @MaxLength(500)
  path?: string;

  @IsOptional() @IsString() @MaxLength(100)
  release?: string;

  @IsOptional() @IsUUID()
  organizationId?: string;

  @IsOptional() @IsUUID()
  libraryId?: string;
}
