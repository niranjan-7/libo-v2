import { Type } from 'class-transformer';
import { IsBoolean, IsInt, IsOptional, IsString, Max, MaxLength, Min, ValidateIf } from 'class-validator';

export class ReadingYearQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1900)
  @Max(3000)
  year?: number;
}

export class UpdateReadingGoalDto {
  /** Books to read this year; null removes the goal. */
  @ValidateIf((dto: UpdateReadingGoalDto) => dto.target !== null)
  @IsInt()
  @Min(1)
  @Max(1000)
  target!: number | null;
}

export class UpdateReadingPreferencesDto {
  @IsBoolean()
  keepHistory!: boolean;
}

/** What to look for; the service asks for at least one. */
export class CreateSavedSearchDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  keywords?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  author?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  genre?: string;
}

export class UpdateSavedSearchDto {
  @IsBoolean()
  alertsOn!: boolean;
}
