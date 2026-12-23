import { ThemeMode } from '@library/contracts';
import { useTheme } from '../../theme/ThemeContext';
import { usePreferences } from './usePreferences';

/** Changes light or dark here at once, and for the person's other devices. */
export function useThemeMode() {
  const { setMode } = useTheme();
  const { save } = usePreferences();
  return (mode: ThemeMode) => {
    setMode(mode);
    save({ theme: mode });
  };
}
