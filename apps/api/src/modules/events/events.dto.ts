import { Transform } from 'class-transformer';
import {
  IsBoolean, IsIn, IsInt, IsISO8601, IsNotEmpty, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateIf,
} from 'class-validator';
import {
  Audience, AUDIENCES, CreateEventRequest, EVENT_KINDS, EventKind, EventRepeat, EventSignupRequest, MAX_EVENT_SESSIONS, SaveEventRequest,
  UpdateEventRequest,
} from '@library/contracts';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export class SaveEventDto implements SaveEventRequest {
  @IsIn(EVENT_KINDS)
  kind!: EventKind;

  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Give the event a name.' })
  @MaxLength(150)
  title!: string;

  @Transform(trim)
  @IsString()
  @MaxLength(4000)
  description!: string;

  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Say where it takes place.' })
  @MaxLength(150)
  place!: string;

  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsISO8601({ strict: true })
  date!: string;

  @Matches(TIME, { message: 'Choose a start time.' })
  startTime!: string;

  @Matches(TIME, { message: 'Choose an end time.' })
  endTime!: string;

  @ValidateIf((e) => e.capacity !== null)
  @IsInt()
  @Min(1)
  @Max(10000)
  capacity!: number | null;

  @IsIn([...AUDIENCES, null])
  audience!: Audience | null;

  @ValidateIf((e) => e.bookId !== null)
  @IsUUID()
  bookId!: string | null;
}

export class CreateEventDto extends SaveEventDto implements CreateEventRequest {
  @IsIn(['WEEKLY', 'FORTNIGHTLY', 'MONTHLY', null])
  repeat!: EventRepeat | null;

  @IsOptional()
  @IsInt()
  @Min(2)
  @Max(MAX_EVENT_SESSIONS)
  sessions?: number;
}

export class UpdateEventDto extends SaveEventDto implements UpdateEventRequest {
  @IsBoolean()
  laterToo!: boolean;
}

export class CancelEventDto {
  @IsBoolean()
  laterToo!: boolean;
}

export class EventSignupDto implements EventSignupRequest {
  @IsUUID()
  userId!: string;

  @IsBoolean()
  laterToo!: boolean;
}

/** One of the two: from the list, or a scanned card. */
export class EventCheckInRequestDto {
  @IsOptional()
  @IsUUID()
  userId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  cardNumber?: string;
}
