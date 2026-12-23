import React from 'react';
import { Link } from 'react-router-dom';
import { SHORTCUT_ACTIONS } from '@library/contracts';
import { keysInUse, SHORTCUT_LABEL } from '../../lib/shortcuts';
import { paths } from '../shell/navigation';
import { Dialog } from '../ui/Dialog';
import { usePreferences } from './usePreferences';

export const ShortcutsDialog: React.FC<{ isStaff: boolean; onClose: () => void }> = ({ isStaff, onClose }) => {
  const keys = keysInUse(usePreferences().preferences?.shortcuts);
  return (
    <Dialog isOpen onClose={onClose} title="Keyboard shortcuts" size="sm">
      <dl className="shortcut-list">
        {SHORTCUT_ACTIONS.filter((a) => isStaff || (a !== 'checkout' && a !== 'return')).map((a) => (
          <div key={a}>
            <dt>{SHORTCUT_LABEL[a]}</dt>
            <dd>{keys[a] ? <kbd>{keys[a]}</kbd> : 'Off'}</dd>
          </div>
        ))}
        {isStaff && (
          <div>
            <dt>Find a member, book or copy</dt>
            <dd>
              <kbd>Ctrl+K</kbd>
            </dd>
          </div>
        )}
      </dl>
      <p className="home-empty">
        Change them or turn them off under{' '}
        <Link to={paths.account} onClick={onClose}>
          My Account
        </Link>
        .
      </p>
    </Dialog>
  );
};
