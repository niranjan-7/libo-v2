import { Type } from 'class-transformer';
import { IsBoolean, IsInt, IsOptional, Max, Min, ValidateIf } from 'class-validator';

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
