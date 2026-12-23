import React, { useState } from 'react';
import { SHORTCUT_ACTIONS, ShortcutAction, ThemeMode } from '@library/contracts';
import { Keyboard, SlidersHorizontal } from 'lucide-react';
import { DEFAULT_KEYS, keyName, keysInUse, SHORTCUT_LABEL } from '../../lib/shortcuts';
import { useTheme } from '../../theme/ThemeContext';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { Switch } from '../ui/Switch';
import { useToast } from '../ui/Toast';
import { useThemeMode } from './useThemeMode';
import { usePreferences } from './usePreferences';

const MODES: { mode: ThemeMode; label: string }[] = [
  { mode: 'light', label: 'Light' },
  { mode: 'dark', label: 'Dark' },
  { mode: 'system', label: 'Same as my device' },
];

/** Light, dark or like the device. */
export const ThemeModeChoice: React.FC = () => {
  const { theme } = useTheme();
  const setMode = useThemeMode();
  return (
    <fieldset className="plain-fieldset">
      <legend>Light or dark</legend>
      <div className="row-actions">
        {MODES.map(({ mode, label }) => (
          <label key={mode} className="check-row">
            <input type="radio" name="theme-mode" checked={theme.mode === mode} onChange={() => setMode(mode)} />
            {label}
          </label>
        ))}
      </div>
    </fieldset>
  );
};

export const AppPreferencesCard: React.FC = () => {
  const { preferences, save, isSaving } = usePreferences();
  const { showToast } = useToast();
  if (!preferences) return null;
  return (
    <Card style={{ padding: '22px' }}>
      <h2>
        <SlidersHorizontal size={18} aria-hidden="true" /> How the app looks and helps
      </h2>
      <p>These follow you to every device.</p>
      <div className="stack-form">
        <ThemeModeChoice />
        <Switch label="Tips on empty pages" checked={!preferences.hideTips} disabled={isSaving} onChange={(on) => save({ hideTips: !on })} />
        <div>
          <Button
            size="sm"
            disabled={isSaving || !preferences.toursDone?.length}
            onClick={() => save({ toursDone: [] }, { onSuccess: () => showToast('You are shown around the next time you open a library.', 'success') })}
          >
            Show me around again
          </Button>
        </div>
      </div>
    </Card>
  );
};

export const ShortcutsCard: React.FC = () => {
  const { preferences, save, isSaving } = usePreferences();
  const [changing, setChanging] = useState<ShortcutAction | null>(null);
  const [problem, setProblem] = useState('');
  if (!preferences) return null;
  const keys = keysInUse(preferences.shortcuts);
  const set = (action: ShortcutAction, key: string | null) => {
    setChanging(null);
    setProblem('');
    save({ shortcuts: { ...preferences.shortcuts, [action]: key } });
  };
  const listen = (action: ShortcutAction) => (e: React.KeyboardEvent) => {
    if (e.key === 'Tab') return setChanging(null); // never a trap for keyboard users
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'Escape') return setChanging(null);
    const name = keyName(e.nativeEvent);
    if (!name) return;
    const taken = SHORTCUT_ACTIONS.find((a) => a !== action && keys[a] === name);
    if (taken) return setProblem(`${name} is already used for "${SHORTCUT_LABEL[taken]}".`);
    if (name === 'Ctrl+K' || name === 'Meta+K') return setProblem(`${name} is always used to find a member, book or copy.`);
    set(action, name);
  };
  return (
    <Card style={{ padding: '22px' }}>
      <h2>
        <Keyboard size={18} aria-hidden="true" /> Keyboard shortcuts
      </h2>
      <p>Single keys do nothing while you are typing in a field. The first two are for library staff.</p>
      <ul className="plain-list feed-list">
        {SHORTCUT_ACTIONS.map((a) => (
          <li key={a}>
            <div>
              {SHORTCUT_LABEL[a]} {keys[a] ? <kbd>{keys[a]}</kbd> : <small>Off</small>}
            </div>
            <div className="row-actions">
              {changing === a ? (
                <button type="button" className="btn primary sm" autoFocus onKeyDown={listen(a)} onBlur={() => setChanging(null)}>
                  Press the new key
                </button>
              ) : (
                <Button
                  size="sm"
                  disabled={isSaving}
                  aria-label={`Change the key for: ${SHORTCUT_LABEL[a]}`}
                  onClick={() => {
                    setProblem('');
                    setChanging(a);
                  }}
                >
                  Change
                </Button>
              )}
              <Button
                size="sm"
                variant="ghost"
                disabled={isSaving}
                aria-label={`Turn ${keys[a] ? 'off' : 'on'}: ${SHORTCUT_LABEL[a]}`}
                onClick={() => set(a, keys[a] ? null : DEFAULT_KEYS[a])}
              >
                {keys[a] ? 'Turn off' : 'Turn on'}
              </Button>
            </div>
          </li>
        ))}
      </ul>
      {problem && (
        <p role="alert" className="form-problem">
          {problem}
        </p>
      )}
    </Card>
  );
};
