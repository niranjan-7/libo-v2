import React, { useEffect, useId, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { CatalogSuggestionDto } from '@library/contracts';
import { Search } from 'lucide-react';
import { withSignal } from '../../api/client';
import { discoveryApi } from '../../api/discovery';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { TextInput } from '../ui/Input';

const KIND = { BOOK: '', AUTHOR: 'Author', GENRE: 'Genre' };

/** The catalog's search field. Suggests while typing; the results below follow what is typed all the same. */
export const SearchBox: React.FC<{
  orgId?: string;
  libraryId?: string;
  value: string;
  onChange: (value: string) => void;
  onChoose: (suggestion: CatalogSuggestionDto) => void;
}> = ({ orgId, libraryId, value, onChange, onChoose }) => {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const typed = useDebouncedValue(value.trim());
  // Asked for with the search shortcut
  const focusAsked = (useLocation().state as { focusSearch?: number } | null)?.focusSearch;
  useEffect(() => {
    if (focusAsked) document.getElementById(`${id}-field`)?.focus();
  }, [focusAsked, id]);
  const { data } = useQuery({
    queryKey: ['catalog', orgId, libraryId, 'suggestions', typed.toLowerCase()],
    queryFn: ({ signal }) => withSignal(signal, () => discoveryApi.suggest(orgId!, libraryId!, typed)),
    enabled: open && typed.length >= 2 && !!orgId && !!libraryId,
    staleTime: 5 * 60_000,
    retry: false, // a nicety: the search itself says when something is wrong
  });
  const options = open && typed && typed === value.trim() ? (data ?? []) : [];
  const close = () => {
    setOpen(false);
    setActive(-1);
  };
  const choose = (option: CatalogSuggestionDto) => {
    close();
    onChoose(option);
  };

  return (
    <div className="search-box" onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && close()}>
      <TextInput
        id={`${id}-field`}
        role="combobox"
        aria-label="Search the catalog"
        aria-expanded={options.length > 0}
        aria-controls={`${id}-list`}
        aria-autocomplete="list"
        aria-activedescendant={options[active] ? `${id}-${active}` : undefined}
        autoComplete="off"
        maxLength={200}
        placeholder="Search by work title, author name, or ISBN..."
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
          setActive(-1);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && options.length > 0) {
            e.preventDefault();
            close();
          } else if (e.key === 'Enter') {
            if (options[active]) choose(options[active]);
            else close();
          } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && options.length > 0) {
            e.preventDefault();
            // One step past either end is the text field itself.
            const places = options.length + 1;
            setActive(((active + 1 + (e.key === 'ArrowDown' ? 1 : -1) + places) % places) - 1);
          }
        }}
        prefixIcon={<Search size={16} />}
      />
      {options.length > 0 && (
        <ul id={`${id}-list`} role="listbox" aria-label="Suggestions" className="search-suggestions">
          {options.map((o, i) => (
            <li
              key={`${o.kind}-${o.kind === 'BOOK' ? o.bookId : o.text}`}
              id={`${id}-${i}`}
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => e.preventDefault()} // keeps the focus in the field
              onClick={() => choose(o)}
            >
              <span>{o.text}</span>
              <small>{o.kind === 'BOOK' ? o.detail : KIND[o.kind]}</small>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};
