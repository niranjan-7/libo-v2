import { Transform } from 'class-transformer';
import { IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';
import { SaveMyProfileRequest } from '@library/contracts';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class SaveMyProfileDto implements SaveMyProfileRequest {
  @IsBoolean()
  visible!: boolean;

  @IsBoolean()
  showShelf!: boolean;

  @Transform(trim)
  @IsString()
  @MaxLength(300)
  about!: string;
}

export class ReadersQueryDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  search?: string;
}
