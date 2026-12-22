import { Transform } from 'class-transformer';
import { IsIn, IsNotEmpty, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

class WithNote {
  @Transform(trim)
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class RequestTransferDto extends WithNote {
  @IsUUID()
  editionId!: string;

  @IsUUID()
  fromLibraryId!: string;

  @IsOptional()
  @IsUUID()
  reservationId?: string;
}

export class SendHereDto {
  @IsUUID()
  editionId!: string;
}

export class SendTransferDto {
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  barcode!: string;
}

export class SendCopyDto extends WithNote {
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  barcode!: string;

  @IsUUID()
  toLibraryId!: string;
}

export class ReceiveTransferDto {
  @IsUUID()
  shelfId!: string;

  @Transform(({ value }) => (typeof value === 'string' ? value.trim() || undefined : value))
  @IsOptional()
  @IsString()
  @MaxLength(100)
  barcode?: string;
}

export class CancelTransferDto {
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}

export class TransfersQueryDto {
  @IsOptional()
  @IsIn(['open', 'closed'])
  show?: 'open' | 'closed';
}

export class AvailabilityQueryDto {
  @IsOptional()
  @IsUUID()
  bookId?: string;

  @IsOptional()
  @IsUUID()
  editionId?: string;
}
