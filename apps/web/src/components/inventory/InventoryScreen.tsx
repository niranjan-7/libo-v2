import React, { useEffect, useState } from 'react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocation } from 'react-router-dom';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { useAuth } from '../../context/AuthContext';
import { api, withSignal } from '../../api/client';
import {
  BATCH_LIMIT,
  BookCopyDto,
  InventoryStatsResponse,
  CopyStatus,
  CopyCondition,
  OrgRole,
} from '@library/contracts';
import { Card, KpiCard } from '../ui/Card';
import { Button } from '../ui/Button';
import { TextInput, Select, FormField } from '../ui/Input';
import { Chip, StatusBadge } from '../ui/Pill';
import { LoadingState, EmptyState, ErrorState } from '../ui/StateIndicators';
import { useToast } from '../ui/Toast';
import { Dialog } from '../ui/Dialog';
import { CopyLabelsDialog } from '../labels/CopyLabelsDialog';
import { ShelfLabelsDialog } from '../labels/ShelfLabelsDialog';
import type { DeskLinkState } from '../shell/QuickFind';
import { CopyBatchDialog } from './CopyBatchDialog';
import { RequestReplacementDialog } from '../copy-care/RequestReplacementDialog';
import { LabelData } from '../labels/labelTemplates';
import {
  Barcode,
  Search,
  Plus,
  RefreshCw,
  MapPin,
  PencilLine,
  Printer,
  QrCode,
} from 'lucide-react';

const toLabel = (copy: BookCopyDto): LabelData => ({
  barcode: copy.barcode,
  title: copy.bookTitle,
  location: copy.homeLocation?.code,
});

interface InventoryScreenProps {
  onSelectBook?: (bookId: string) => void;
  onLocateRack?: (rackCode: string) => void;
}

export const InventoryScreen: React.FC<InventoryScreenProps> = ({
  onSelectBook,
  onLocateRack,
}) => {
  const { currentOrg, currentLibrary, currentRole } = useAuth();
  const { showToast } = useToast();


  // Filters
  const location = useLocation();
  const linkedBarcode = (location.state as DeskLinkState | null)?.barcode;
  const [searchTerm, setSearchTerm] = useState(linkedBarcode ?? '');
  const debouncedSearch = useDebouncedValue(searchTerm.trim());
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [conditionFilter, setConditionFilter] = useState<string>('all');

  // Quick-find opened this page, or was used again while on it: show just that copy.
  useEffect(() => {
    if (!linkedBarcode) return;
    setSearchTerm(linkedBarcode);
    setStatusFilter('all');
    setConditionFilter('all');
  }, [linkedBarcode, location.key]);

  // Register Copy Modal State
  const [showAddModal, setShowAddModal] = useState(false);
  const [newBarcode, setNewBarcode] = useState('');
  const [selectedEditionId, setSelectedEditionId] = useState('');
  const [selectedLocationId, setSelectedLocationId] = useState('');
  const [newCondition, setNewCondition] = useState<CopyCondition>(CopyCondition.NEW);
  const [newStatus, setNewStatus] = useState<CopyStatus>(CopyStatus.AVAILABLE);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Copies picked for label printing or a batch change. Kept by id so a pick survives changing the filters.
  const [selected, setSelected] = useState<Map<string, BookCopyDto>>(new Map());
  const [showLabels, setShowLabels] = useState(false);
  const [shelfLabels, setShelfLabels] = useState(false);
  const [showBatch, setShowBatch] = useState(false);
  const [caringFor, setCaringFor] = useState<BookCopyDto | null>(null);

  const libraryId = currentLibrary?.libraryId;
  useEffect(() => {
    setSelected(new Map());
  }, [libraryId]);

  const toggleSelected = (copy: BookCopyDto) =>
    setSelected((prev) => {
      const next = new Map(prev);
      if (next.has(copy.copyId)) next.delete(copy.copyId);
      else next.set(copy.copyId, copy);
      return next;
    });

  // Available Editions & Shelves for the modal
  const [catalogEditions, setCatalogEditions] = useState<{ editionId: string; label: string }[]>([]);
  const [shelfLocations, setShelfLocations] = useState<{ locationId: string; label: string }[]>([]);

  const orgId = currentOrg?.organization.organizationId;
  const queryClient = useQueryClient();
  const filters = {
    search: debouncedSearch || undefined,
    status: statusFilter !== 'all' ? (statusFilter as CopyStatus) : undefined,
    condition: conditionFilter !== 'all' ? (conditionFilter as CopyCondition) : undefined,
    limit: 100,
  };
  const inventoryQuery = useQuery({
    queryKey: ['inventory', orgId, libraryId, filters],
    queryFn: ({ signal }) => withSignal(signal, () => api.inventory.getInventory(orgId!, libraryId!, filters)),
    enabled: !!orgId && !!libraryId,
    placeholderData: keepPreviousData,
  });
  const items = inventoryQuery.data?.items ?? [];
  const stats: InventoryStatsResponse = inventoryQuery.data?.stats ?? {
    totalCopies: 0,
    availableCopies: 0,
    loanedCopies: 0,
    exceptionsCount: 0,
  };
  const loading = inventoryQuery.isPending;
  const hasLoaded = inventoryQuery.data !== undefined;
  const fetchInventory = () => queryClient.invalidateQueries({ queryKey: ['inventory', orgId, libraryId] });

  const allVisibleSelected = items.length > 0 && items.every((c) => selected.has(c.copyId));
  const toggleAllVisible = () =>
    setSelected((prev) => {
      const next = new Map(prev);
      for (const c of items) {
        if (allVisibleSelected) next.delete(c.copyId);
        else next.set(c.copyId, c);
      }
      return next;
    });

  // Load editions and shelves when opening Add Modal
  const openAddModal = async () => {
    if (!currentOrg || !currentLibrary) return;
    setShowAddModal(true);

    try {
      // Fetch catalog works to extract edition IDs
      const catRes = await api.catalog.search(
        currentOrg.organization.organizationId,
        currentLibrary.libraryId,
        { limit: 50 },
      );

      const editionsList: { editionId: string; label: string }[] = [];
      for (const b of catRes.items) {
        if (b.editions && b.editions.length > 0) {
          for (const ed of b.editions) {
            editionsList.push({
              editionId: ed.editionId,
              label: `${b.title} (${ed.editionLabel} - ${ed.format})`,
            });
          }
        }
      }
      setCatalogEditions(editionsList);
      if (editionsList.length > 0 && !selectedEditionId) {
        setSelectedEditionId(editionsList[0].editionId);
      }

      const shelves = await api.inventory.getShelves(
        currentOrg.organization.organizationId,
        currentLibrary.libraryId
      );
      const shelvesList = shelves.map((s) => ({ locationId: s.locationId, label: `${s.code} · ${s.name}` }));
      setShelfLocations(shelvesList);
      if (shelvesList.length > 0 && !selectedLocationId) {
        setSelectedLocationId(shelvesList[0].locationId);
      }
    } catch (err) {
      // Fallback
    }
  };

  const handleCreateCopy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentOrg || !currentLibrary) return;

    if (!newBarcode.trim()) {
      showToast('Barcode is required', 'error');
      return;
    }

    setIsSubmitting(true);
    try {
      const created = await api.inventory.createCopy(
        currentOrg.organization.organizationId,
        currentLibrary.libraryId,
        {
          editionId: selectedEditionId,
          barcode: newBarcode.trim().toUpperCase(),
          condition: newCondition,
          status: newStatus,
          homeLocationId: selectedLocationId,
        },
      );

      // Pick the new copy for labels: a freshly registered copy usually needs one.
      setSelected((prev) => new Map(prev).set(created.copyId, created));
      showToast(`Copy '${newBarcode.toUpperCase()}' registered and selected for label printing`, 'success');
      setShowAddModal(false);
      setNewBarcode('');
      await fetchInventory();
    } catch (err: any) {
      showToast(err.message || 'Failed to register copy', 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  const canManage = currentRole === OrgRole.OWNER || currentRole === OrgRole.ADMIN;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
      {/* Header */}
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
            Copy Inventory
          </h1>
          <p style={{ color: 'var(--muted)', fontSize: '14px', margin: 0 }}>
            Physical copy tracking, barcodes, conditions, and stock status for <strong>{currentLibrary?.name}</strong>.
          </p>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px' }}>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => fetchInventory()}
            disabled={inventoryQuery.isFetching}
            iconLeft={<RefreshCw size={14} className={inventoryQuery.isFetching ? 'spin' : ''} />}
          >
            Refresh
          </Button>

          <Button
            variant="secondary"
            size="sm"
            onClick={() => setShowBatch(true)}
            disabled={selected.size === 0 || selected.size > BATCH_LIMIT}
            iconLeft={<PencilLine size={14} />}
            title={
              selected.size === 0
                ? 'Select copies in the table to change them together'
                : selected.size > BATCH_LIMIT
                  ? `Select up to ${BATCH_LIMIT} copies at a time`
                  : undefined
            }
          >
            Change copies{selected.size > 0 ? ` (${selected.size})` : ''}
          </Button>

          <Button
            variant="secondary"
            size="sm"
            onClick={() => setShowLabels(true)}
            disabled={selected.size === 0}
            iconLeft={<Printer size={14} />}
            title={selected.size === 0 ? 'Select copies in the table to print their labels' : undefined}
          >
            Print labels{selected.size > 0 ? ` (${selected.size})` : ''}
          </Button>

          <Button variant="secondary" size="sm" onClick={() => setShelfLabels(true)} iconLeft={<QrCode size={14} />}>
            Shelf labels
          </Button>

          {canManage && (
            <Button
              variant="primary"
              size="sm"
              onClick={openAddModal}
              iconLeft={<Plus size={14} />}
            >
              Register Copy
            </Button>
          )}
        </div>
      </div>

      {/* KPI Cards Row */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '16px' }}>
        <KpiCard
          loading={!hasLoaded}
          label="Total Physical Copies"
          value={stats.totalCopies}
          caption="Tracked barcodes in branch"
        />
        <KpiCard
          loading={!hasLoaded}
          label="Available On Shelf"
          value={stats.availableCopies}
          caption="Ready for loan or browsing"
        />
        <KpiCard
          loading={!hasLoaded}
          label="Active Loans"
          value={stats.loanedCopies}
          caption="Checked out to readers"
        />
        <KpiCard
          loading={!hasLoaded}
          label="Exceptions & Wear"
          value={stats.exceptionsCount}
          caption="Damaged, lost, or withdrawn"
        />
      </div>

      {/* Filters Card */}
      <Card className="catalog-filters" style={{ padding: '20px' }}>
        <TextInput
          placeholder="Search by barcode, work title, or location name..."
          value={searchTerm}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSearchTerm(e.target.value)}
          prefixIcon={<Search size={16} />}
        />

        <div>
          <Select
            aria-label="Status"
            value={statusFilter}
            onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setStatusFilter(e.target.value)}
            options={[
              { value: 'all', label: 'All Statuses' },
              { value: CopyStatus.AVAILABLE, label: 'Available' },
              { value: CopyStatus.LOANED, label: 'Loaned' },
              { value: CopyStatus.ON_HOLD, label: 'On Hold' },
              { value: CopyStatus.IN_TRANSIT, label: 'In transit' },
              { value: CopyStatus.LOST, label: 'Lost' },
              { value: CopyStatus.DAMAGED, label: 'Damaged' },
              { value: CopyStatus.WITHDRAWN, label: 'Withdrawn' },
            ]}
          />
        </div>

        <div>
          <Select
            aria-label="Condition"
            value={conditionFilter}
            onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setConditionFilter(e.target.value)}
            options={[
              { value: 'all', label: 'All Conditions' },
              { value: CopyCondition.NEW, label: 'New' },
              { value: CopyCondition.GOOD, label: 'Good' },
              { value: CopyCondition.MINOR_WEAR, label: 'Minor Wear' },
              { value: CopyCondition.DAMAGED, label: 'Damaged' },
            ]}
          />
        </div>
      </Card>

      {/* Inventory Table */}
      {inventoryQuery.isError && !inventoryQuery.data ? (
        <ErrorState
          title="The inventory didn't load"
          message={(inventoryQuery.error as Error).message}
          onRetry={() => inventoryQuery.refetch()}
        />
      ) : loading ? (
        <div style={{ padding: '60px', display: 'flex', justifyContent: 'center' }}>
          <LoadingState message="Loading physical copy inventory..." />
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          title="No Copies Found"
          description="No physical copies match your query. You can register a new copy or clear filters."
          action={
            canManage
              ? {
                  label: 'Register Copy',
                  onClick: openAddModal,
                }
              : undefined
          }
        />
      ) : (
        <div className="table-responsive" style={{ border: '1px solid var(--border)', borderRadius: '12px', background: 'var(--surface)' }}>
          <table className="data-table" style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
            <thead>
              <tr style={{ borderBottom: '1px solid var(--border)', background: 'var(--canvas)' }}>
                <th style={{ padding: '14px 0 14px 16px', width: '1%' }}>
                  <input
                    type="checkbox"
                    aria-label="Select all copies shown"
                    checked={allVisibleSelected}
                    onChange={toggleAllVisible}
                  />
                </th>
                <th style={{ padding: '14px 16px', fontSize: '12px', fontWeight: 600, color: 'var(--muted)' }}>Barcode</th>
                <th style={{ padding: '14px 16px', fontSize: '12px', fontWeight: 600, color: 'var(--muted)' }}>Work Title & Author</th>
                <th style={{ padding: '14px 16px', fontSize: '12px', fontWeight: 600, color: 'var(--muted)' }}>Edition</th>
                <th style={{ padding: '14px 16px', fontSize: '12px', fontWeight: 600, color: 'var(--muted)' }}>Home Location</th>
                <th style={{ padding: '14px 16px', fontSize: '12px', fontWeight: 600, color: 'var(--muted)' }}>Status</th>
                <th style={{ padding: '14px 16px', fontSize: '12px', fontWeight: 600, color: 'var(--muted)' }}>Condition</th>
                <th style={{ padding: '14px 16px', fontSize: '12px', fontWeight: 600, color: 'var(--muted)', textAlign: 'right' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {items.map((copy) => {
                const rackMatch = copy.homeLocation?.code.match(/F\d+-R([A-Z])/i);
                const rackCode = rackMatch ? rackMatch[1].toUpperCase() : 'A';

                return (
                  <tr key={copy.copyId} style={{ borderBottom: '1px solid var(--border)' }}>
                    <td style={{ padding: '14px 0 14px 16px' }}>
                      <input
                        type="checkbox"
                        aria-label={`Select ${copy.barcode}`}
                        checked={selected.has(copy.copyId)}
                        onChange={() => toggleSelected(copy)}
                      />
                    </td>
                    <td style={{ padding: '14px 16px', fontFamily: 'monospace', fontWeight: 700, color: 'var(--text)' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <Barcode size={16} style={{ color: 'var(--accent-text)' }} />
                        <span>{copy.barcode}</span>
                      </div>
                    </td>
                    <td style={{ padding: '14px 16px' }}>
                      <strong
                        style={{
                          display: 'block',
                          fontSize: '14px',
                          color: 'var(--text)',
                          fontFamily: 'var(--font-heading)',
                        }}
                      >
                        {copy.bookTitle}
                      </strong>
                      <span style={{ fontSize: '12px', color: 'var(--muted)' }}>
                        {copy.authorName || 'Author'}
                      </span>
                    </td>
                    <td style={{ padding: '14px 16px', fontSize: '13px', color: 'var(--text-secondary)' }}>
                      {copy.editionLabel} &bull; {copy.format}
                    </td>
                    <td style={{ padding: '14px 16px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <MapPin size={14} style={{ color: 'var(--accent-text)' }} />
                        <span style={{ fontSize: '13px', color: 'var(--text)' }}>
                          {copy.homeLocation?.name || copy.homeLocation?.code}
                        </span>
                      </div>
                      <span style={{ fontSize: '11px', color: 'var(--muted)' }}>
                        Code: {copy.homeLocation?.code}
                      </span>
                    </td>
                    <td style={{ padding: '14px 16px' }}>
                      <StatusBadge status={copy.status} />
                    </td>
                    <td style={{ padding: '14px 16px' }}>
                      <Chip>{copy.condition}</Chip>
                    </td>
                    <td style={{ padding: '14px 16px', textAlign: 'right' }}>
                      <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
                        {onLocateRack && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => onLocateRack(rackCode)}
                            iconLeft={<MapPin size={12} />}
                          >
                            Locate
                          </Button>
                        )}
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setCaringFor(copy)}
                          aria-label={`Care: history and replacement of ${copy.barcode}`}
                        >
                          Care
                        </Button>
                        {onSelectBook && (
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => onSelectBook(copy.bookId)}
                          >
                            Details
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {shelfLabels && <ShelfLabelsDialog onClose={() => setShelfLabels(false)} />}
      <CopyLabelsDialog
        isOpen={showLabels}
        onClose={() => setShowLabels(false)}
        labels={Array.from(selected.values(), toLabel)}
        libraryName={currentLibrary?.name}
      />

      <CopyBatchDialog
        isOpen={showBatch}
        copies={Array.from(selected.values())}
        onClose={() => setShowBatch(false)}
        onDone={() => {
          setShowBatch(false);
          setSelected(new Map());
        }}
      />

      {caringFor && <RequestReplacementDialog copy={caringFor} onClose={() => setCaringFor(null)} />}

      {/* Register Physical Copy Modal */}
      <Dialog
        isOpen={showAddModal}
        onClose={() => setShowAddModal(false)}
        title="Register Physical Copy"
      >
        <form onSubmit={handleCreateCopy} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <p style={{ color: 'var(--muted)', fontSize: '13px', margin: 0 }}>
            Add a physical book copy to <strong>{currentLibrary?.name}</strong> inventory with unique barcode and home shelf placement.
          </p>

          <FormField label="Conceptual Title & Edition" required>
            <Select
              value={selectedEditionId}
              onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setSelectedEditionId(e.target.value)}
              options={catalogEditions.map((ed) => ({ value: ed.editionId, label: ed.label }))}
            />
          </FormField>

          <FormField label="Unique Barcode" required hint="Must be unique within this library branch (e.g. CP-00999)">
            <TextInput
              placeholder="e.g. CP-00999"
              value={newBarcode}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => setNewBarcode(e.target.value)}
              required
            />
          </FormField>

          <FormField label="Home Shelf Location" required>
            <Select
              value={selectedLocationId}
              onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setSelectedLocationId(e.target.value)}
              options={shelfLocations.map((loc) => ({ value: loc.locationId, label: loc.label }))}
            />
          </FormField>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
            <FormField label="Initial Condition">
              <Select
                value={newCondition}
                onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setNewCondition(e.target.value as CopyCondition)}
                options={[
                  { value: CopyCondition.NEW, label: 'New' },
                  { value: CopyCondition.GOOD, label: 'Good' },
                  { value: CopyCondition.MINOR_WEAR, label: 'Minor Wear' },
                  { value: CopyCondition.DAMAGED, label: 'Damaged' },
                ]}
              />
            </FormField>

            <FormField label="Initial Status">
              <Select
                value={newStatus}
                onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setNewStatus(e.target.value as CopyStatus)}
                options={[
                  { value: CopyStatus.AVAILABLE, label: 'Available' },
                  { value: CopyStatus.ON_HOLD, label: 'On Hold' },
                  { value: CopyStatus.LOANED, label: 'Loaned' },
                ]}
              />
            </FormField>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '12px' }}>
            <Button variant="ghost" type="button" onClick={() => setShowAddModal(false)}>
              Cancel
            </Button>
            <Button variant="primary" type="submit" disabled={isSubmitting}>
              {isSubmitting ? 'Registering...' : 'Register Copy'}
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
};
