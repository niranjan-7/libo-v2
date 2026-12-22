import {
  IsBoolean,
  IsString,
  IsNotEmpty,
  IsUUID,
  IsOptional,
  IsEnum,
  IsIn,
  MaxLength,
  IsInt,
  Min,
  Max,
  IsNumber,
} from 'class-validator';
import { Type } from 'class-transformer';
import { CopyCondition, ReservationStatus, LoanStatus } from '@library/contracts';

export class CheckoutDto {
  @IsString()
  @IsNotEmpty()
  barcode!: string;

  @IsUUID()
  readerUserId!: string;

  @IsUUID()
  @IsOptional()
  reservationId?: string;

  /** How the copy looks; left out: the same as before */
  @IsEnum(CopyCondition)
  @IsOptional()
  condition?: CopyCondition;

  @IsString()
  @IsOptional()
  @MaxLength(500)
  conditionNote?: string;

  /** Keep a condition record even if nothing changed, so a photo can be added to it */
  @IsBoolean()
  @IsOptional()
  recordCondition?: boolean;
}

export class ReturnDto {
  @IsString()
  @IsNotEmpty()
  barcode!: string;

  /** Also ask for this copy to be replaced */
  @IsBoolean()
  @IsOptional()
  requestReplacement?: boolean;

  /** How the copy looks; left out: the same as before */
  @IsEnum(CopyCondition)
  @IsOptional()
  condition?: CopyCondition;

  @IsString()
  @IsOptional()
  @MaxLength(500)
  conditionNote?: string;

  /** Keep a condition record even if nothing changed, so a photo can be added to it */
  @IsBoolean()
  @IsOptional()
  recordCondition?: boolean;
}

export class CreateReservationDto {
  @IsUUID()
  editionId!: string;

  @IsUUID()
  @IsOptional()
  readerUserId?: string;
}

export class ReadyForPickupDto {
  @IsUUID()
  @IsOptional()
  pickupLocationId?: string;
}

export class UpdateCirculationPolicyDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(90)
  loanPeriodDays?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(10)
  maxExtensions?: number;

  @IsOptional()
  @IsBoolean()
  blockRenewalWhenWaiting?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(1_000_000)
  renewalFineLimit?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10)
  loanHistoryYears?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100_000)
  damageFee?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(20)
  maxActiveLoans?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(20)
  maxPendingReservations?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(12)
  @Max(336)
  pickupWindowHours?: number;

  @IsOptional()
  @IsString()
  currencyCode?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  dailyOverdueFineRate?: number;
}

export class LoansQueryDto {
  @IsOptional()
  @IsUUID()
  readerUserId?: string;

  @IsOptional()
  @IsString()
  search?: string;

  @IsOptional()
  @IsEnum(LoanStatus)
  status?: LoanStatus;

  /** Still out and due back today, by the library's calendar */
  @IsOptional()
  @IsIn(['true'])
  dueToday?: 'true';

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  limit?: number = 50;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset?: number = 0;
}

export class ReservationsQueryDto {
  @IsOptional()
  @IsUUID()
  readerUserId?: string;

  @IsOptional()
  @IsUUID()
  editionId?: string;

  @IsOptional()
  @IsEnum(ReservationStatus)
  status?: ReservationStatus;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  limit?: number = 50;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset?: number = 0;
}
