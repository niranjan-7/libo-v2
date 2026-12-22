import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { CopyCondition, ReplacementReason, ResolveConditionAlertRequest } from '@library/contracts';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class CreateReplacementDto {
  @IsUUID()
  copyId!: string;

  @IsIn(['DAMAGED', 'LOST', 'WORN'])
  reason!: ReplacementReason;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(10_000_000)
  estimatedCost?: number;
}

export class ReplacementsQueryDto {
  @IsOptional()
  @IsIn(['open', 'closed'])
  show?: 'open' | 'closed';
}

export class ReceiveReplacementDto {
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  barcode!: string;
}

export class CancelReplacementDto {
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}

export class ResolveAlertDto implements ResolveConditionAlertRequest {
  @IsIn(['REPAIRED', 'DISMISSED', 'REPLACE'])
  decision!: 'REPAIRED' | 'DISMISSED' | 'REPLACE';

  @IsOptional()
  @IsEnum(CopyCondition)
  condition?: CopyCondition;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class MarkLoanLostDto {
  @IsOptional()
  @IsBoolean()
  requestReplacement?: boolean;
}

export class WeedingQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(20)
  years?: number = 2;
}

export class StartStocktakeDto {
  /** Left out: the whole branch */
  @IsOptional()
  @IsUUID()
  shelfId?: string;
}

export class StocktakeScanDto {
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  barcode!: string;

  /** The shelf being counted; ignored when the stocktake is of one shelf */
  @IsOptional()
  @IsUUID()
  shelfId?: string;
}

export class CompleteStocktakeDto {
  @IsBoolean()
  markMissingLost!: boolean;

  @IsBoolean()
  moveMisplaced!: boolean;
}
