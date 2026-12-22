import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsISO8601, IsNotEmpty, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { Audience, AUDIENCES, SaveChallengeRequest } from '@library/contracts';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class SaveChallengeDto implements SaveChallengeRequest {
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Give the challenge a name.' })
  @MaxLength(150)
  title!: string;

  @Transform(trim)
  @IsString()
  @MaxLength(2000)
  description!: string;

  @IsInt()
  @Min(1)
  @Max(1000)
  targetBooks!: number;

  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsISO8601({ strict: true })
  startsOn!: string;

  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsISO8601({ strict: true })
  endsOn!: string;

  @ValidateIf((c) => c.categoryId !== null)
  @IsUUID()
  categoryId!: string | null;

  @IsIn([...AUDIENCES, null])
  audience!: Audience | null;

  @IsBoolean()
  leaderboard!: boolean;
}

export class ShowNameDto {
  @IsBoolean()
  showName!: boolean;
}
