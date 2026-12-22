import { Transform } from 'class-transformer';
import { IsISO8601, IsNotEmpty, IsString, IsUUID, Matches, MaxLength, ValidateIf } from 'class-validator';
import { SaveFoundItemRequest } from '@library/contracts';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class SaveFoundItemDto implements SaveFoundItemRequest {
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  description!: string;

  @Transform(trim)
  @IsString()
  @MaxLength(150)
  foundWhere!: string;

  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsISO8601({ strict: true })
  foundOn!: string;

  @Transform(trim)
  @IsString()
  @MaxLength(1000)
  privateNote!: string;
}

export class ClaimDto {
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Say something only the owner would know.' })
  @MaxLength(1000)
  message!: string;
}

export class ReturnFoundItemDto {
  /** null: to someone who came to the desk without claiming it here */
  @ValidateIf((o) => o.claimantUserId !== null)
  @IsUUID()
  claimantUserId!: string | null;
}
