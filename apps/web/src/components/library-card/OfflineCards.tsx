import React from 'react';
import { LibraryCardFace } from './LibraryCardFace';
import { savedCards } from './savedCards';

/** The reader's saved cards, for when the server can't be reached at all. The last open library's comes first. */
export const OfflineCards: React.FC = () => {
  const active = localStorage.getItem('active_lib_id');
  const cards = Object.entries(savedCards()).sort(([a], [b]) => Number(b === active) - Number(a === active));
  if (cards.length === 0) return null;
  return (
    <section aria-label="Your library card" style={{ display: 'grid', gap: '16px', marginTop: '28px' }}>
      <p style={{ margin: 0, fontSize: '13px' }}>You can still use your library card:</p>
      {cards.map(([libraryId, { card, qrSrc }]) => (
        <LibraryCardFace key={libraryId} card={card} qrSrc={qrSrc} />
      ))}
    </section>
  );
};
