import {
  IsString,
  IsOptional,
  IsEnum,
  IsIn,
  IsUUID,
  IsInt,
  Min,
  Max,
  IsNotEmpty,
  IsArray,
  ArrayMaxSize,
  ArrayNotEmpty,
  IsBoolean,
  IsNumber,
  IsUrl,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { Audience, AUDIENCES, BATCH_LIMIT, CopyCondition, CopyStatus } from '@library/contracts';

export class CatalogSuggestDto {
  @IsString()
  @MaxLength(200)
  q!: string;
}

export class CatalogQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  search?: string;

  @IsOptional()
  @IsString()
  category?: string;

  /** Part of an author's name */
  @IsOptional()
  @IsString()
  author?: string;

  @IsOptional()
  @IsString()
  status?: string;

  @IsOptional()
  @IsString()
  sort?: 'relevance' | 'title' | 'year';

  /** Only books whose first copy reached this library in the last N days. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(365)
  addedWithinDays?: number;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  language?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  format?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(9998)
  yearFrom?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(9998)
  yearTo?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  limit?: number = 20;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset?: number = 0;
}

export class CreateBookCopyDto {
  @IsUUID()
  editionId!: string;

  @IsString()
  @IsNotEmpty()
  barcode!: string;

  @IsEnum(CopyCondition)
  @IsOptional()
  condition: CopyCondition = CopyCondition.GOOD;

  // Only a transfer can put a copy in transit.
  @IsIn(Object.values(CopyStatus).filter((s) => s !== CopyStatus.IN_TRANSIT))
  @IsOptional()
  status: CopyStatus = CopyStatus.AVAILABLE;

  @IsUUID()
  homeLocationId!: string;
}

export class InventoryQueryDto {
  @IsOptional()
  @IsString()
  search?: string;

  @IsOptional()
  @IsEnum(CopyStatus)
  status?: CopyStatus;

  @IsOptional()
  @IsEnum(CopyCondition)
  condition?: CopyCondition;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  limit?: number = 25;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset?: number = 0;
}

export class UpdateCopiesDto {
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(BATCH_LIMIT)
  @IsUUID(undefined, { each: true })
  copyIds!: string[];

  @IsOptional()
  @IsIn([CopyStatus.AVAILABLE, CopyStatus.LOST, CopyStatus.WITHDRAWN])
  status?: CopyStatus.AVAILABLE | CopyStatus.LOST | CopyStatus.WITHDRAWN;

  @IsOptional()
  @IsEnum(CopyCondition)
  condition?: CopyCondition;

  @IsOptional()
  @IsUUID()
  homeLocationId?: string;

  @IsOptional()
  @IsBoolean()
  referenceOnly?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class CatalogImportRowDto {
  @IsOptional()
  @IsUUID()
  suggestionId?: string;

  @IsOptional()
  @IsUUID()
  donationId?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(20000)
  pages?: number;

  @IsString()
  @IsOptional()
  @MaxLength(30)
  isbn?: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  title!: string;

  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @MaxLength(255, { each: true })
  authors!: string[];

  @IsString()
  @IsOptional()
  @MaxLength(100)
  category?: string;

  @IsString()
  @IsOptional()
  @MaxLength(255)
  publisher?: string;

  @IsInt()
  @Min(1000)
  @Max(2100)
  @IsOptional()
  publicationYear?: number;

  @IsString()
  @IsOptional()
  @MaxLength(50)
  format?: string;

  @IsString()
  @IsOptional()
  @MaxLength(50)
  language?: string;

  @IsString()
  @IsOptional()
  @MaxLength(5000)
  synopsis?: string;

  @IsUrl({ protocols: ['https'], require_protocol: true })
  @IsOptional()
  @MaxLength(500)
  coverUrl?: string;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(1_000_000)
  @IsOptional()
  replacementCost?: number;

  @IsInt()
  @Min(1)
  @Max(50)
  copies!: number;

  @IsString()
  @IsOptional()
  @MaxLength(100)
  shelfCode?: string;
}

export class CatalogImportDto {
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => CatalogImportRowDto)
  rows!: CatalogImportRowDto[];

  @IsBoolean()
  @IsOptional()
  findCovers?: boolean;
}

export class BookAudienceDto {
  @IsIn([...AUDIENCES, null])
  audience!: Audience | null;
}

export class BookLookupDto {
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(30, { each: true })
  isbns!: string[];
}
