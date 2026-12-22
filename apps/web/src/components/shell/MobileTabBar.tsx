import React from 'react';
import { NavLink } from 'react-router-dom';
import { BookOpen, Clock, Home, IdCard, Menu } from 'lucide-react';
import { LibrarySection, paths } from './navigation';

const TABS: { section: LibrarySection; label: string; icon: typeof Home }[] = [
  { section: 'home', label: 'Home', icon: Home },
  { section: 'catalog', label: 'Catalog', icon: BookOpen },
  { section: 'my-loans', label: 'My Loans', icon: Clock },
  { section: 'card', label: 'Card', icon: IdCard },
];

/** Bottom tabs for readers on phones (hidden on wider screens). "More" opens the full menu. */
export const MobileTabBar: React.FC<{ libraryId: string; onMore: () => void }> = ({ libraryId, onMore }) => (
  <nav className="mobile-tab-bar" aria-label="Main pages">
    {TABS.map(({ section, label, icon: Icon }) => (
      <NavLink key={section} to={paths.librarySection(libraryId, section)}>
        <Icon size={20} aria-hidden="true" />
        {label}
      </NavLink>
    ))}
    <button type="button" onClick={onMore}>
      <Menu size={20} aria-hidden="true" />
      More
    </button>
  </nav>
);
