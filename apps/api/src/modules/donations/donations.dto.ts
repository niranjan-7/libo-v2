import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { CopyCondition, OfferDonationRequest } from '@library/contracts';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
/** An empty field counts as not filled in */
const optional = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || undefined : value);

export class OfferDonationDto implements OfferDonationRequest {
  @Transform(optional)
  @IsOptional()
  @IsString()
  @MaxLength(30)
  isbn?: string;

  @Transform(optional)
  @IsOptional()
  @IsString()
  @MaxLength(500)
  title?: string;

  @Transform(optional)
  @IsOptional()
  @IsString()
  @MaxLength(255)
  author?: string;

  @IsIn([CopyCondition.NEW, CopyCondition.GOOD, CopyCondition.MINOR_WEAR], { message: 'Say what condition it is in.' })
  condition!: CopyCondition;

  @Transform(trim)
  @IsString()
  @MaxLength(500)
  message!: string;

  @IsBoolean()
  showName!: boolean;
}

export class DecideDonationDto {
  @IsBoolean()
  accept!: boolean;

  @Transform(trim)
  @IsString()
  @MaxLength(500)
  note!: string;
}
