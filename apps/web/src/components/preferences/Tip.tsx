import React from 'react';
import { Lightbulb } from 'lucide-react';
import { usePreferences } from './usePreferences';

/** Friendly guidance on an empty screen. Each person can hide all of them; My Account brings them back. */
export const Tip: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { preferences, save } = usePreferences();
  if (!preferences || preferences.hideTips) return null; // not known yet: better none than one that vanishes
  return (
    <aside className="tip" aria-label="Tip">
      <Lightbulb size={16} aria-hidden="true" />
      <p>{children}</p>
      <button type="button" className="link-button" onClick={() => save({ hideTips: true })}>
        Hide tips
      </button>
    </aside>
  );
};
