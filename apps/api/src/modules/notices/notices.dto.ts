import { IsBoolean, IsIn, IsISO8601, IsNotEmpty, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { Transform } from 'class-transformer';
import { NoticeKind, SaveNoticeRequest } from '@library/contracts';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class SaveNoticeDto implements SaveNoticeRequest {
  @IsIn(['CLOSURE', 'HOLIDAY', 'NEW_ARRIVALS', 'GENERAL'])
  kind!: NoticeKind;

  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  title!: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(2000)
  body?: string;

  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsISO8601({ strict: true })
  startsOn!: string;

  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsISO8601({ strict: true })
  endsOn!: string;

  @IsBoolean()
  wholeOrganization!: boolean;

  @IsBoolean()
  notify!: boolean;
}
