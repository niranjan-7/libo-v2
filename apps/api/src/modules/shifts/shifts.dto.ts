import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsISO8601, IsNotEmpty, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { SaveShiftRequest } from '@library/contracts';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export class SaveShiftDto implements SaveShiftRequest {
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Give the shift a name.' })
  @MaxLength(150)
  title!: string;

  @Transform(trim)
  @IsString()
  @MaxLength(1000)
  notes!: string;

  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsISO8601({ strict: true })
  date!: string;

  @Matches(TIME, { message: 'Choose a start time.' })
  startTime!: string;

  @Matches(TIME, { message: 'Choose an end time.' })
  endTime!: string;

  @IsInt()
  @Min(1)
  @Max(100)
  places!: number;
}

/** An answer to a volunteer or, once the shift has begun, whether they came. */
export class ShiftPersonAnswerDto {
  @IsOptional()
  @IsIn(['APPROVED', 'DECLINED'])
  status?: 'APPROVED' | 'DECLINED';

  @IsOptional()
  @IsBoolean()
  attended?: boolean;
}
