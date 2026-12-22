import { ArrayMaxSize, IsArray } from 'class-validator';
import { BadRequestException } from '@nestjs/common';
import { ClosureDto, DayHoursDto } from '@library/contracts';

export const MAX_CLOSURES = 200;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** Shape only; `cleanOpeningHours` checks the contents and explains what's wrong. */
export class UpdateOpeningHoursDto {
  @IsArray()
  weekly!: unknown[];

  @IsArray()
  @ArrayMaxSize(MAX_CLOSURES)
  closures!: unknown[];
}

export function cleanOpeningHours(dto: UpdateOpeningHoursDto): {
  weekly: (DayHoursDto | null)[];
  closures: ClosureDto[];
} {
  if (dto.weekly.length !== 7) throw new BadRequestException('Give hours for all seven days, Sunday first');
  const weekly = dto.weekly.map((day: any, i) => {
    if (day === null) return null;
    if (!TIME.test(day?.opensAt) || !TIME.test(day?.closesAt)) {
      throw new BadRequestException(`${DAY_NAMES[i]}: enter opening and closing times as HH:MM`);
    }
    if (day.opensAt >= day.closesAt) {
      throw new BadRequestException(`${DAY_NAMES[i]}: closing time must be after opening time`);
    }
    return { opensAt: day.opensAt as string, closesAt: day.closesAt as string };
  });
  if (weekly.every((day) => day === null)) {
    throw new BadRequestException('The library must open on at least one day a week');
  }

  const closures = dto.closures.map((c: any) => {
    const name = typeof c?.name === 'string' ? c.name.trim() : '';
    if (!name || name.length > 100) throw new BadRequestException('Give every closure a name of up to 100 characters');
    const endDate = c.endDate || c.startDate;
    if (!isDate(c.startDate) || !isDate(endDate)) throw new BadRequestException(`${name}: enter a valid date`);
    if (endDate < c.startDate) throw new BadRequestException(`${name}: the last day is before the first day`);
    if (Date.parse(endDate) - Date.parse(c.startDate) >= 365 * 24 * 60 * 60 * 1000) {
      throw new BadRequestException(`${name}: a closure can last up to a year`);
    }
    return { name, startDate: c.startDate as string, endDate: endDate as string, yearly: c.yearly === true };
  });
  closures.sort((a, b) => a.startDate.localeCompare(b.startDate));
  return { weekly, closures };
}

/** A real calendar day: 2026-02-30 is not. */
function isDate(value: unknown): boolean {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}
