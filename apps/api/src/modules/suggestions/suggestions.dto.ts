import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || undefined : value);

export class CreateSuggestionDto {
  @Transform(trim)
  @IsOptional()
  @IsString()
  @MaxLength(500)
  title?: string;

  @Transform(trim)
  @IsOptional()
  @IsString()
  @MaxLength(255)
  author?: string;

  @Transform(trim)
  @IsOptional()
  @IsString()
  @MaxLength(30)
  isbn?: string;

  @Transform(trim)
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class DecideSuggestionDto {
  @IsIn(['APPROVE', 'DECLINE'])
  decision!: 'APPROVE' | 'DECLINE';

  @Transform(trim)
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class SuggestionsQueryDto {
  @IsOptional()
  @IsIn(['open', 'closed'])
  show?: 'open' | 'closed';
}
