import { SHORTCUT_ACTIONS, ShortcutAction, ShortcutKeys } from '@library/contracts';

export const DEFAULT_KEYS: Record<ShortcutAction, string> = { checkout: 'F2', return: 'F3', search: '/', help: '?' };
export const SHORTCUT_LABEL: Record<ShortcutAction, string> = {
  checkout: 'Check out a book',
  return: 'Return a book',
  search: 'Search',
  help: 'Show the shortcuts',
};

/** What each action listens to now; null when it is turned off. */
export const keysInUse = (own: ShortcutKeys = {}): Record<ShortcutAction, string | null> =>
  Object.fromEntries(SHORTCUT_ACTIONS.map((a) => [a, own[a] === undefined ? DEFAULT_KEYS[a] : own[a]])) as Record<ShortcutAction, string | null>;

type Pressed = Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey'>;

/** "F2", "/" or "Alt+C"; null for keys that can't be a shortcut, such as Enter or Tab. */
export function keyName(e: Pressed): string | null {
  const fn = /^F([1-9]|1[0-2])$/.test(e.key);
  // With Alt, some keyboards type another character; the key itself is meant.
  const letter = /^Key([A-Z])$/.exec(e.code)?.[1];
  const key = fn ? e.key : letter && (e.ctrlKey || e.altKey || e.metaKey || /^[a-z]$/i.test(e.key)) ? letter : /^[!-~]$/.test(e.key) ? e.key : null;
  if (!key) return null;
  const shift = e.shiftKey && (fn || !!letter); // for a sign like "?", Shift is part of it
  return [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', shift && 'Shift', e.metaKey && 'Meta', key].filter(Boolean).join('+');
}

/** Keys that type something, so they are left alone while someone is writing. */
export const typesText = (name: string) => !/^(Ctrl|Alt|Meta)\+|^(Shift\+)?F\d/.test(name);

export function isWriting(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
}
