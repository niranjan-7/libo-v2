import { IsNotEmpty, IsString, Matches, MaxLength } from 'class-validator';

export class KioskPinDto {
  @Matches(/^\d{4,6}$/, { message: 'The PIN is 4 to 6 digits.' })
  pin!: string;
}

export class KioskCardDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  cardNumber!: string;
}

export class KioskCheckoutRequestDto extends KioskCardDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  barcode!: string;
}
