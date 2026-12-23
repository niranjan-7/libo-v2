import { useEffect, useRef } from 'react';
import { SHORTCUT_ACTIONS, ShortcutAction } from '@library/contracts';
import { isWriting, keyName, keysInUse, typesText } from '../../lib/shortcuts';
import { usePreferences } from './usePreferences';

/** Listens for the person's own shortcuts. An action that is missing here leaves its key alone. */
export function useShortcuts(actions: Partial<Record<ShortcutAction, () => void>>) {
  const { preferences } = usePreferences();
  const current = useRef({ actions, keys: keysInUse(preferences?.shortcuts) });
  current.current = { actions, keys: keysInUse(preferences?.shortcuts) };
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const name = e.defaultPrevented || e.repeat ? null : keyName(e);
      if (!name) return;
      const { actions: now, keys } = current.current;
      const action = SHORTCUT_ACTIONS.find((a) => keys[a] === name);
      const run = action && now[action];
      if (!run || (typesText(name) && isWriting(e.target)) || document.querySelector('[role="dialog"]')) return;
      e.preventDefault();
      run();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}
