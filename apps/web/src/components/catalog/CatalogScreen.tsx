import React, { Suspense, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { paths } from '../shell/navigation';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { useAuth } from '../../context/AuthContext';
import { api, withSignal } from '../../api/client';
import { OrgRole } from '@library/contracts';
import { BookCard } from '../ui/BookCard';
import { TextInput, Select } from '../ui/Input';
import { Button } from '../ui/Button';
import { Chip } from '../ui/Pill';
import { Card } from '../ui/Card';
import { LoadingState, EmptyState, ErrorState } from '../ui/StateIndicators';
import { useToast } from '../ui/Toast';
import { Bell, Search, Sparkles, RefreshCw, Upload, ImageDown, X } from 'lucide-react';
import { lazyScreen } from '../../lib/lazyScreens';
import { ImportBooksDialog } from './ImportBooksDialog';
import { WishlistButton } from '../reading/WishlistButton';
import { OpeningHoursLine } from '../opening-hours/OpeningHoursLine';

const SavedSearchesDialog = lazyScreen(() => import('./SavedSearchesDialog'), 'SavedSearchesDialog');

interface CatalogScreenProps {
  onSelectBook: (bookId: string) => void;
  onLocateRack?: (rackCode: string) => void;
}

const CATEGORIES = [
  'All',
  'Fiction',
  'Nonfiction',
  'Science Fiction',
  'Thriller',
  'Mystery',
];

export const CatalogScreen: React.FC<CatalogScreenProps> = ({ onSelectBook }) => {
  const { currentOrg, currentLibrary, currentRole, activeLibrary } = useAuth();
  // Only owners/admins may load the demo catalog (the API enforces this too).
  const canSeedDemo = currentRole === OrgRole.OWNER || currentRole === OrgRole.ADMIN;
  // Owners, admins and this library's librarians manage its books (the API enforces this too).
  const isStaff = canSeedDemo || activeLibrary?.role === 'LIBRARIAN';
  const { showToast } = useToast();

  const [seeding, setSeeding] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [findingCovers, setFindingCovers] = useState(false);

  // Filters
  const [searchTerm, setSearchTerm] = useState('');
  const debouncedSearch = useDebouncedValue(searchTerm.trim());
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [statusFilter, setStatusFilter] = useState<'all' | 'available'>('all');
  const [sortOption, setSortOption] = useState<'relevance' | 'title' | 'year'>('relevance');

  const [authorFilter, setAuthorFilter] = useState('');
  const [savedOpen, setSavedOpen] = useState(false);

  // Alerts link here with filters. They're taken over once, then dropped from the address,
  // so changing a filter on the page doesn't leave the address saying something else.
  const [params, setParams] = useSearchParams();
  useEffect(() => {
    const [search, author, genre] = ['search', 'author', 'genre'].map((name) => params.get(name) ?? '');
    const saved = params.has('saved');
    if (!search && !author && !genre && !saved) return;
    if (saved) setSavedOpen(true);
    else {
      setSearchTerm(search);
      setAuthorFilter(author);
      setSelectedCategory(genre || 'All');
      setStatusFilter('all');
      if (params.get('sort') === 'year') setSortOption('year');
    }
    setParams({}, { replace: true });
  }, [params, setParams]);

  const orgId = currentOrg?.organization.organizationId;
  const libraryId = currentLibrary?.libraryId;
  const queryClient = useQueryClient();
  const filters = {
    search: debouncedSearch || undefined,
    category: selectedCategory !== 'All' ? selectedCategory : undefined,
    author: authorFilter || undefined,
    status: statusFilter !== 'all' ? statusFilter : undefined,
    sort: sortOption,
    limit: 50,
  };
  // Each filter combination is cached separately, so a late answer to an old search can't overwrite a newer one.
  const catalogQuery = useQuery({
    queryKey: ['catalog', orgId, libraryId, filters],
    queryFn: ({ signal }) => withSignal(signal, () => api.catalog.search(orgId!, libraryId!, filters)),
    enabled: !!orgId && !!libraryId,
    placeholderData: keepPreviousData,
  });
  const isFiltered = !!searchTerm.trim() || !!authorFilter || selectedCategory !== 'All';
  const books = catalogQuery.data?.items ?? [];
  const total = catalogQuery.data?.total ?? 0;
  const loading = catalogQuery.isPending;
  const fetchCatalog = () => queryClient.invalidateQueries({ queryKey: ['catalog', orgId, libraryId] });

  const handleSeedDemo = async () => {
    if (!currentOrg || !currentLibrary) return;
    setSeeding(true);
    try {
      await api.catalog.seedDemo(
        currentOrg.organization.organizationId,
        currentLibrary.libraryId,
      );
      showToast('Demo catalog and floor racks seeded successfully!', 'success');
      await fetchCatalog();
    } catch (err: any) {
      showToast(err.message || 'Failed to seed demo catalog', 'error');
    } finally {
      setSeeding(false);
    }
  };

  const handleFindCovers = async () => {
    if (!orgId || !libraryId) return;
    setFindingCovers(true);
    try {
      const res = await api.catalog.refreshCovers(orgId, libraryId);
      if (res.checked === 0) {
        showToast('Every book here already has a cover, or none could be found earlier.', 'info');
      } else {
        const more = res.remaining > 0 ? ` ${res.remaining} more to check: click again.` : '';
        showToast(`Found ${res.found} of ${res.checked} covers on Open Library.${more}`, res.found > 0 ? 'success' : 'info');
      }
      await fetchCatalog();
    } catch (err) {
      showToast((err as Error).message || "Covers couldn't be looked up", 'error');
    } finally {
      setFindingCovers(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
      {isStaff && orgId && libraryId && (
        <ImportBooksDialog isOpen={importOpen} onClose={() => setImportOpen(false)} orgId={orgId} libraryId={libraryId} />
      )}
      {savedOpen && orgId && libraryId && (
        <Suspense fallback={null}>
          <SavedSearchesDialog
            orgId={orgId}
            libraryId={libraryId}
            current={{
              keywords: searchTerm.trim(),
              author: authorFilter,
              genre: selectedCategory === 'All' ? '' : selectedCategory,
            }}
            onClose={() => setSavedOpen(false)}
          />
        </Suspense>
      )}
      {/* Top Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '16px' }}>
        <div>
          <h1
            style={{
              fontFamily: 'var(--font-heading)',
              fontSize: '28px',
              fontWeight: 700,
              color: 'var(--text)',
              margin: '0 0 6px 0',
            }}
          >
            Catalog & Search
          </h1>
          <p style={{ color: 'var(--muted)', fontSize: '14px', margin: 0 }}>
            Browse conceptual titles and inspect live copy inventory for <strong>{currentLibrary?.name}</strong>.
          </p>
          <OpeningHoursLine />
        </div>

        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
          <Button variant="secondary" size="sm" onClick={() => setSavedOpen(true)} iconLeft={<Bell size={14} />}>
            {isFiltered ? 'Save this search' : 'Saved searches'}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => fetchCatalog()}
            disabled={catalogQuery.isFetching}
            iconLeft={<RefreshCw size={14} className={catalogQuery.isFetching ? 'spin' : ''} />}
          >
            Refresh
          </Button>
          {isStaff && (
            <>
              <Button
                variant="secondary"
                size="sm"
                onClick={handleFindCovers}
                isLoading={findingCovers}
                disabled={findingCovers}
                iconLeft={<ImageDown size={14} />}
                title="Look up missing covers on Open Library"
              >
                Find covers
              </Button>
              <Button variant="primary" size="sm" onClick={() => setImportOpen(true)} iconLeft={<Upload size={14} />}>
                Import books
              </Button>
            </>
          )}
          {canSeedDemo && (
            <Button
              variant="primary"
              size="sm"
              onClick={handleSeedDemo}
              disabled={seeding}
              iconLeft={<Sparkles size={14} />}
            >
              {seeding ? 'Seeding...' : 'Seed Demo Data'}
            </Button>
          )}
        </div>
      </div>

      {/* Filter and Search Bar */}
      <Card style={{ padding: '20px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
        <div className="catalog-filters">
          <TextInput
            placeholder="Search by work title, author name, or ISBN..."
            value={searchTerm}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSearchTerm(e.target.value)}
            prefixIcon={<Search size={16} />}
          />

          <div>
            <Select
              value={statusFilter}
              onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setStatusFilter(e.target.value as 'all' | 'available')}
              options={[
                { value: 'all', label: 'All Availability' },
                { value: 'available', label: 'In Stock Only' },
              ]}
            />
          </div>

          <div>
            <Select
              value={sortOption}
              onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setSortOption(e.target.value as any)}
              options={[
                { value: 'relevance', label: 'Sort: Relevance' },
                { value: 'title', label: 'Sort: Title (A-Z)' },
                { value: 'year', label: 'Sort: Newest First' },
              ]}
            />
          </div>
        </div>

        {/* Category Pills */}
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
          <span style={{ fontSize: '12px', fontWeight: 600, color: 'var(--muted)', marginRight: '4px' }}>
            Genres:
          </span>
          {(CATEGORIES.includes(selectedCategory) ? CATEGORIES : [...CATEGORIES, selectedCategory]).map((cat) => (
            <Chip
              key={cat}
              active={selectedCategory === cat}
              onClick={() => setSelectedCategory(cat)}
            >
              {cat}
            </Chip>
          ))}
          {authorFilter && (
            <Chip active onClick={() => setAuthorFilter('')} aria-label={`Stop filtering by author ${authorFilter}`}>
              Author: {authorFilter} <X size={12} />
            </Chip>
          )}
        </div>
      </Card>

      {/* Catalog Results Grid */}
      {catalogQuery.isError && !catalogQuery.data ? (
        <ErrorState
          title="The catalog didn't load"
          message={(catalogQuery.error as Error).message}
          onRetry={() => catalogQuery.refetch()}
        />
      ) : loading ? (
        <div style={{ padding: '60px', display: 'flex', justifyContent: 'center' }}>
          <LoadingState message="Searching library catalog..." />
        </div>
      ) : books.length === 0 ? (
        <>
        <EmptyState
          title="No Books Found"
          description={
            isFiltered
              ? 'No books match your active filter criteria. Try adjusting your search term or category.'
              : canSeedDemo
                ? 'This library has no books yet. Add titles and copies from the inventory, or load the demo catalog to explore.'
                : 'This library has no books in its catalog yet.'
          }
          action={
            canSeedDemo && !isFiltered
              ? { label: 'Load Demo Catalog', onClick: handleSeedDemo }
              : undefined
          }
        />
        {searchTerm.trim() && libraryId && (
          <p style={{ textAlign: 'center', fontSize: '14px' }}>
            Not in the library?{' '}
            <Link to={`${paths.librarySection(libraryId, 'suggestions')}?title=${encodeURIComponent(searchTerm.trim())}`}>
              Suggest it
            </Link>
          </p>
        )}
        </>
      ) : (
        <>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: '13px', color: 'var(--muted)' }}>
              Showing <strong>{books.length}</strong> of <strong>{total}</strong> works
            </span>
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 280px), 1fr))',
              gap: '24px',
            }}
          >
            {books.map((b) => {
              const primaryAuthor = b.authors[0]?.name || 'Unknown Author';
              const primaryCategory = b.categories[0]?.name || 'Fiction';
              const bookItem = {
                id: b.bookId,
                title: b.title,
                author: primaryAuthor,
                year: b.publicationYear || 2021,
                tag: primaryCategory,
                status: b.availableCopies > 0 ? 'Available' : 'On loan',
                copies: b.availableCopies,
                rating: b.averageRating.toFixed(1),
                coverUrl: b.coverUrl,
              };

              return (
                <BookCard
                  key={b.bookId}
                  book={bookItem}
                  action={<WishlistButton bookId={b.bookId} title={b.title} compact />}
                  onExplore={() => onSelectBook(b.bookId)}
                />
              );
            })}
          </div>
        </>
      )}
    </div>
  );
};
