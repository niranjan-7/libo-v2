import { Transform } from 'class-transformer';
import { Equals, IsBoolean, IsEmail, IsInt, IsISO8601, IsNotEmpty, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidateIf } from 'class-validator';
import { AddChildRequest, ChildLimits, LinkGuardianRequest } from '@library/contracts';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class ChildLimitsDto implements ChildLimits {
  @ValidateIf((c) => c.maxLoans !== null)
  @IsInt()
  @Min(0)
  @Max(100)
  maxLoans!: number | null;

  @IsBoolean()
  childrenOnly!: boolean;
}

export class AddChildDto extends ChildLimitsDto implements AddChildRequest {
  @Transform(trim)
  @IsString()
  @MinLength(2, { message: "Give the child's name." })
  @MaxLength(100)
  name!: string;

  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: "Give the child's date of birth." })
  @IsISO8601({ strict: true })
  dateOfBirth!: string;

  @Equals(true, { message: "A parent or guardian has to agree on the child's behalf." })
  consent!: boolean;
}

export class LinkGuardianDto implements LinkGuardianRequest {
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: "Scan or type the parent's card number." })
  @MaxLength(40)
  guardianCardNumber!: string;

  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: "Give the child's date of birth." })
  @IsISO8601({ strict: true })
  dateOfBirth!: string;

  @Equals(true, { message: "A parent or guardian has to agree on the child's behalf." })
  consent!: boolean;
}

export class ChildHoldDto {
  @IsUUID()
  editionId!: string;
}

export class OwnSignInDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  @IsEmail()
  @MaxLength(255)
  email!: string;
}
