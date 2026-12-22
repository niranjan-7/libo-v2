import React, { useEffect, useRef, useState } from 'react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { Barcode, BookOpen, Search, User } from 'lucide-react';
import { QuickFindResponse } from '@library/contracts';
import { api, withSignal } from '../../api/client';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { Dialog } from '../ui/Dialog';
import { LibrarySection, paths } from './navigation';

interface Result {
  key: string;
  group: string;
  title: string;
  detail: string;
  icon: React.ReactNode;
  path: string;
  state?: DeskLinkState;
}

/** What a result hands to the screen it opens. In history state, not the address: card numbers are private. */
export interface DeskLinkState {
  cardNumber?: string;
  barcode?: string;
}

const toResults = (libraryId: string, found?: QuickFindResponse): Result[] => {
  if (!found) return [];
  const section = (s: LibrarySection) => paths.librarySection(libraryId, s);
  return [
    ...found.copies.map((c) => ({
      key: `copy-${c.copyId}`,
      group: 'Copies',
      title: c.barcode,
      detail: `${c.bookTitle} · ${c.status.replace(/_/g, ' ').toLowerCase()}`,
      icon: <Barcode size={16} />,
      path: section('inventory'),
      state: { barcode: c.barcode },
    })),
    ...found.readers.map((r) => ({
      key: `reader-${r.userId}`,
      group: 'Members',
      title: r.name,
      detail: [r.email, `card ${r.cardNumber}`].filter(Boolean).join(' · '),
      icon: <User size={16} />,
      path: section('circulation'),
      state: { cardNumber: r.cardNumber },
    })),
    ...found.books.map((b) => ({
      key: `book-${b.bookId}`,
      group: 'Books',
      title: b.title,
      detail: [b.authorName, b.isbn].filter(Boolean).join(' · '),
      icon: <BookOpen size={16} />,
      path: paths.book(libraryId, b.bookId),
    })),
  ];
};

/** Staff search box for members, books and copies (Ctrl+K). A scanner types a code and presses Enter, which opens the match. */
export const QuickFind: React.FC<{ orgId: string; libraryId: string; onClose: () => void }> = ({
  orgId,
  libraryId,
  onClose,
}) => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [text, setText] = useState('');
  const [active, setActive] = useState(0);
  const [opening, setOpening] = useState(false);
  const [openError, setOpenError] = useState('');
  const listRef = useRef<HTMLUListElement>(null);
  const latest = useRef('');
  const q = text.trim();
  const debounced = useDebouncedValue(q, 200);

  const searchFor = (term: string) => ({
    queryKey: ['quick-find', orgId, libraryId, term],
    queryFn: ({ signal }: { signal: AbortSignal }) => withSignal(signal, () => api.quickFind(orgId, libraryId, term)),
    staleTime: 15_000,
  });
  const search = useQuery({ ...searchFor(debounced), enabled: debounced.length >= 2, placeholderData: keepPreviousData });
  const results = q.length >= 2 ? toResults(libraryId, search.data) : [];
  // Results for what is typed now, not for a moment ago.
  const current = q === debounced && !search.isPlaceholderData && search.isSuccess;

  useEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' });
  }, [active]);

  const open = (result: Result) => {
    onClose();
    navigate(result.path, { state: result.state });
  };

  const onEnter = async () => {
    if (q.length < 2) return;
    if (current) {
      if (results[active]) open(results[active]);
      return;
    }
    // Enter came before the results, as it does from a scanner: wait for them and open the best match.
    setOpening(true);
    setOpenError('');
    try {
      const [first] = toResults(libraryId, await queryClient.fetchQuery(searchFor(q)));
      if (first && latest.current === q) open(first);
    } catch (err) {
      setOpenError((err as Error).message);
    } finally {
      setOpening(false);
    }
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (results.length) setActive((i) => (i + (e.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (!opening) void onEnter();
    }
  };

  const error = openError || (search.isError ? (search.error as Error).message : '');
  const message =
    q.length < 2
      ? 'Type a name, email, title or ISBN, or scan a barcode or library card.'
      : error || (current && results.length === 0 ? `Nothing found for "${q}".` : results.length === 0 ? 'Searching...' : '');

  return (
    <Dialog isOpen onClose={onClose} title="Find" size="lg">
      <div className="quick-find">
        <div className="quick-find-box">
          <Search size={18} aria-hidden="true" />
          <input
            autoFocus
            role="combobox"
            aria-label="Find a member, book or copy"
            aria-expanded={results.length > 0}
            aria-controls="quick-find-results"
            aria-activedescendant={results[active] ? `quick-find-${active}` : undefined}
            aria-autocomplete="list"
            autoComplete="off"
            spellCheck={false}
            placeholder="Name, email, title, ISBN or barcode"
            value={text}
            onChange={(e) => {
              latest.current = e.target.value.trim();
              setText(e.target.value);
              setActive(0);
              setOpenError('');
            }}
            onKeyDown={onKeyDown}
          />
        </div>
        {message && (
          <p className="quick-find-message" role={error ? 'alert' : 'status'}>
            {message}
          </p>
        )}
        <ul id="quick-find-results" role="listbox" aria-label="Results" ref={listRef}>
          {results.map((r, i) => (
            <React.Fragment key={r.key}>
              {r.group !== results[i - 1]?.group && (
                <li role="presentation" className="quick-find-group">
                  {r.group}
                </li>
              )}
              <li
                id={`quick-find-${i}`}
                role="option"
                aria-selected={i === active}
                onMouseMove={() => setActive(i)}
                onClick={() => open(r)}
              >
                {r.icon}
                <span>
                  <strong>{r.title}</strong>
                  <small>{r.detail}</small>
                </span>
              </li>
            </React.Fragment>
          ))}
        </ul>
      </div>
    </Dialog>
  );
};
