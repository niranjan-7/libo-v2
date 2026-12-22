import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsISO8601, IsNotEmpty, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { CheckInIssueRequest, PERIODICAL_FREQUENCIES, PeriodicalFrequency, PeriodicalKind, SavePeriodicalRequest } from '@library/contracts';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class SavePeriodicalDto implements SavePeriodicalRequest {
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Give it a title.' })
  @MaxLength(300)
  title!: string;

  @IsIn(['MAGAZINE', 'NEWSPAPER'])
  kind!: PeriodicalKind;

  @Transform(trim)
  @IsString()
  @MaxLength(255)
  publisher!: string;

  @IsIn(PERIODICAL_FREQUENCIES)
  frequency!: PeriodicalFrequency;

  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsISO8601({ strict: true })
  nextDueOn!: string;

  @IsBoolean()
  libraryOnly!: boolean;

  @ValidateIf((p) => p.archiveAfterMonths !== null)
  @IsInt()
  @Min(1)
  @Max(120)
  archiveAfterMonths!: number | null;

  @IsUUID(undefined, { message: 'Choose a shelf.' })
  shelfId!: string;
}

export class CheckInIssueDto implements CheckInIssueRequest {
  @IsOptional()
  @IsUUID()
  issueId?: string;

  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Say which issue it is.' })
  @MaxLength(100)
  label!: string;

  @IsInt()
  @Min(1)
  @Max(50)
  copies!: number;
}
