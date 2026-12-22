import { Transform } from 'class-transformer';
import { IsBoolean, IsInt, IsNotEmpty, IsNumber, IsString, IsUUID, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { SavePlanRequest } from '@library/contracts';

export class SavePlanDto implements SavePlanRequest {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  name!: string;

  @IsInt()
  @Min(0)
  @Max(100)
  maxLoans!: number;

  @IsInt()
  @Min(0)
  @Max(100)
  maxHolds!: number;

  @IsInt()
  @Min(1)
  @Max(365)
  loanDays!: number;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(1_000_000)
  fee!: number;

  @ValidateIf((o) => o.validMonths !== null)
  @IsInt()
  @Min(1)
  @Max(60)
  validMonths!: number | null;
}

export class PlanOpenDto {
  @IsBoolean()
  open!: boolean;
}

export class AssignPlanDto {
  /** null takes the member's plan away */
  @ValidateIf((o) => o.planId !== null)
  @IsUUID()
  planId!: string | null;
}
