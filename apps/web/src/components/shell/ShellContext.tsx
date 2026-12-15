import React, { createContext, useContext } from 'react';

/** Shell-level dialogs that pages can open (they are rendered once by AppShell). */
export interface ShellActions {
  openCreateOrg: () => void;
  openCreateLibrary: () => void;
  openInvite: () => void;
  openAcceptInvite: (token?: string) => void;
  closeMobileNav: () => void;
}

const ShellContext = createContext<ShellActions | null>(null);

export const ShellProvider: React.FC<{ value: ShellActions; children: React.ReactNode }> = ({ value, children }) => (
  <ShellContext.Provider value={value}>{children}</ShellContext.Provider>
);

export function useShell(): ShellActions {
  const ctx = useContext(ShellContext);
  if (!ctx) throw new Error('useShell must be used inside AppShell');
  return ctx;
}
