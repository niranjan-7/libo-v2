import { Type } from 'class-transformer';
import { ArrayUnique, IsArray, IsBoolean, IsIn, IsOptional, IsString, Matches, MaxLength, ValidateIf, ValidateNested } from 'class-validator';
import { SHORTCUT_ACTIONS, ShortcutAction, ShortcutKeys, ThemeMode, TourName, UserPreferences } from '@library/contracts';

/** "F2", "/", "Alt+C": at most three held keys and one more */
const KEY = /^((Ctrl|Alt|Shift|Meta)\+){0,3}(F([1-9]|1[0-2])|[!-~])$/;

class ShortcutKeysDto implements ShortcutKeys {
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @Matches(KEY)
  checkout?: string | null;

  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @Matches(KEY)
  return?: string | null;

  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @Matches(KEY)
  search?: string | null;

  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @Matches(KEY)
  help?: string | null;
}
// Fails to compile when an action is missing above.
const _all: Record<ShortcutAction, keyof ShortcutKeysDto> = Object.fromEntries(SHORTCUT_ACTIONS.map((a) => [a, a])) as Record<ShortcutAction, keyof ShortcutKeysDto>;
void _all;

/** Only what changes; the rest stays as it was. */
export class SavePreferencesDto implements Partial<UserPreferences> {
  @IsOptional()
  @IsIn(['light', 'dark', 'system'])
  theme?: ThemeMode;

  @IsOptional()
  @ValidateNested()
  @Type(() => ShortcutKeysDto)
  shortcuts?: ShortcutKeysDto;

  @IsOptional()
  @IsBoolean()
  hideTips?: boolean;

  @IsOptional()
  @IsBoolean()
  errorSummary?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsIn(['staff', 'reader'], { each: true })
  @MaxLength(10, { each: true })
  toursDone?: TourName[];
}
