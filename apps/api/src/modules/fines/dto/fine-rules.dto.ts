import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { BATCH_LIMIT, CreateFineEventRequest, DecideWaiverRequest, FineRulesDto } from '@library/contracts';

const MONEY = { maxDecimalPlaces: 2 };
const MOST = 1_000_000;
const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class FormatRateDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  format!: string;

  @IsNumber(MONEY)
  @Min(0)
  @Max(MOST)
  dailyRate!: number;
}

export class PlanRateDto {
  @IsUUID()
  planId!: string;

  @IsInt()
  @Min(0)
  @Max(200)
  percent!: number;
}

export class UpdateFineRulesDto implements Omit<FineRulesDto, 'planRates'> {
  @IsInt()
  @Min(0)
  @Max(60)
  gracePeriodDays!: number;

  /** null for no limit */
  @IsOptional()
  @IsNumber(MONEY)
  @Min(0.01)
  @Max(MOST)
  maxPerLoan!: number | null;

  @IsBoolean()
  capAtReplacementCost!: boolean;

  @IsArray()
  @ArrayMaxSize(50)
  @ArrayUnique((r: FormatRateDto) => r?.format, { message: 'Each format can have only one rate.' })
  @ValidateNested({ each: true })
  @Type(() => FormatRateDto)
  formatRates!: FormatRateDto[];

  /** Left out: they stay as they are */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ArrayUnique((r: PlanRateDto) => r?.planId, { message: 'Each plan can have only one rate.' })
  @ValidateNested({ each: true })
  @Type(() => PlanRateDto)
  planRates?: PlanRateDto[];
}

export class CreateFineEventDto implements CreateFineEventRequest {
  @IsIn(['AMNESTY', 'READ_AWAY'])
  kind!: 'AMNESTY' | 'READ_AWAY';

  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;

  @Matches(DAY, { message: 'The first day must be a date.' })
  startsOn!: string;

  @Matches(DAY, { message: 'The last day must be a date.' })
  endsOn!: string;

  @IsOptional()
  @IsNumber(MONEY)
  @Min(0)
  @Max(MOST)
  waiveUpTo?: number;

  @IsOptional()
  @IsNumber(MONEY)
  @Min(0.01)
  @Max(MOST)
  amountPerBook?: number;

  @IsOptional()
  @IsNumber(MONEY)
  @Min(0.01)
  @Max(MOST)
  maxPerReader?: number;
}

export class CreateWaiverRequestDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(BATCH_LIMIT)
  @IsUUID(undefined, { each: true })
  fineIds!: string[];

  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Tell the library why.' })
  @MaxLength(1000)
  message!: string;
}

export class DecideWaiverDto implements DecideWaiverRequest {
  @IsIn(['APPROVE', 'PARTLY_APPROVE', 'REJECT'])
  decision!: 'APPROVE' | 'PARTLY_APPROVE' | 'REJECT';

  @IsOptional()
  @IsNumber(MONEY)
  @Min(0.01)
  amount?: number;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  note?: string;
}
