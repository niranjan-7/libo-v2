import React, { useMemo, useState } from 'react';
import { RackDetailResponse } from '@library/contracts';
import { BookOpen, Check, Copy, Search, X } from 'lucide-react';
import { Button } from '../../ui/Button';
import { Card } from '../../ui/Card';
import { Chip, StatusBadge } from '../../ui/Pill';
import { LoadingState } from '../../ui/StateIndicators';
import { useToast } from '../../ui/Toast';

/** The selected rack: its shelves, and the copies on the chosen shelf. */
export const RackInspector: React.FC<{
  isPanoramic: boolean;
  onClose: () => void;
  selectedRackCode: string;
  rackDetails: RackDetailResponse | null;
  loading: boolean;
  selectedShelfNumber: number | null;
  onSelectShelf: (shelfNumber: number) => void;
  onSelectBook?: (bookId: string) => void;
}> = ({ isPanoramic, onClose, selectedRackCode, rackDetails, loading, selectedShelfNumber, onSelectShelf, onSelectBook }) => {
  const { showToast } = useToast();
  const [shelfBookSearch, setShelfBookSearch] = useState('');
  const [copiedBarcode, setCopiedBarcode] = useState<string | null>(null);

  const activeShelf = rackDetails?.shelves.find((s) => s.shelfNumber === selectedShelfNumber);
  const filteredShelfCopies = useMemo(() => {
    if (!activeShelf) return [];
    if (!shelfBookSearch.trim()) return activeShelf.copies;
    const q = shelfBookSearch.toLowerCase();
    return activeShelf.copies.filter(
      (c) =>
        c.bookTitle.toLowerCase().includes(q) ||
        (c.authorName && c.authorName.toLowerCase().includes(q)) ||
        c.barcode.toLowerCase().includes(q),
    );
  }, [activeShelf, shelfBookSearch]);

  const handleCopyBarcode = (barcode: string) => {
    navigator.clipboard.writeText(barcode);
    setCopiedBarcode(barcode);
    showToast(`Barcode ${barcode} copied`, 'info');
    setTimeout(() => setCopiedBarcode(null), 1800);
  };

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: '16px',
        ...(isPanoramic
          ? {
              position: 'absolute',
              right: '24px',
              top: '16px',
              bottom: '24px',
              width: '420px',
              maxWidth: '90vw',
              zIndex: 30,
              boxShadow: '-8px 12px 40px rgba(0, 0, 0, 0.22)',
              borderRadius: '16px',
              overflow: 'hidden',
              animation: 'enterFadeSlide 0.25s ease-out',
            }
          : {}),
      }}
    >
      <Card style={{ padding: '22px', height: isPanoramic ? '100%' : 'auto', overflowY: 'auto' }}>
        {/* Header & Drawer Controls */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '16px' }}>
          <div>
            <span style={{ fontSize: '11px', color: 'var(--muted)', textTransform: 'uppercase', fontWeight: 800, letterSpacing: '0.04em' }}>
              Physical Location Record
            </span>
            <h2
              style={{
                fontFamily: 'var(--font-heading)',
                fontSize: '22px',
                fontWeight: 800,
                margin: '2px 0 0 0',
                color: 'var(--text)',
              }}
            >
              {rackDetails ? `${rackDetails.rackName}` : `Rack ${selectedRackCode}`}
            </h2>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Chip active>Rack #{selectedRackCode}</Chip>
            {isPanoramic && (
              <button
                onClick={() => onClose()}
                className="icon-btn"
                style={{ width: '28px', height: '28px' }}
                title="Close Inspector Drawer"
              >
                <X size={14} />
              </button>
            )}
          </div>
        </div>

        {loading ? (
          <div style={{ padding: '40px', display: 'flex', justifyContent: 'center' }}>
            <LoadingState message={`Inspecting Rack ${selectedRackCode}...`} />
          </div>
        ) : !rackDetails ? (
          <p style={{ color: 'var(--muted)' }}>Select a rack on the map to inspect its shelf contents.</p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
            {/* Shelves List Tabs */}
            <div>
              <label style={{ fontSize: '11px', fontWeight: 800, color: 'var(--muted)', textTransform: 'uppercase', display: 'block', marginBottom: '8px' }}>
                SELECT SHELF LEVEL (1 - {rackDetails.shelves.length}):
              </label>
              <div style={{ display: 'grid', gridTemplateColumns: `repeat(${Math.min(6, rackDetails.shelves.length || 1)}, 1fr)`, gap: '6px' }}>
                {rackDetails.shelves.map((shelf) => {
                  const isCurrent = shelf.shelfNumber === selectedShelfNumber;
                  const hasBooks = shelf.totalCopies > 0;

                  return (
                    <button
                      key={shelf.shelfLocationId}
                      onClick={() => onSelectShelf(shelf.shelfNumber)}
                      style={{
                        padding: '8px 4px',
                        borderRadius: '8px',
                        border: isCurrent ? '2px solid var(--accent)' : '1px solid var(--border)',
                        background: isCurrent
                          ? 'var(--accent)'
                          : hasBooks
                          ? 'var(--surface)'
                          : 'var(--canvas)',
                        color: isCurrent ? '#fff' : hasBooks ? 'var(--text)' : 'var(--muted)',
                        cursor: 'pointer',
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        gap: '2px',
                        transition: 'all 0.15s ease',
                      }}
                    >
                      <span style={{ fontSize: '13px', fontWeight: 800 }}>S{shelf.shelfNumber}</span>
                      <span style={{ fontSize: '10px', opacity: 0.9 }}>
                        {shelf.totalCopies} bks
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Active Shelf Contents */}
            {activeShelf && (
              <div
                style={{
                  padding: '16px',
                  background: 'var(--canvas)',
                  borderRadius: '12px',
                  border: '1px solid var(--border)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '12px',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <strong style={{ fontSize: '15px', color: 'var(--text)' }}>
                      Shelf {activeShelf.shelfNumber} ({activeShelf.shelfCode})
                    </strong>
                    <span style={{ display: 'block', fontSize: '12px', color: 'var(--muted)' }}>
                      {activeShelf.uniqueTitlesCount} unique titles &bull; {activeShelf.totalCopies} physical copies
                    </span>
                  </div>
                  <StatusBadge
                    status={activeShelf.availableCopies > 0 ? 'AVAILABLE' : 'LOANED'}
                  />
                </div>

                {/* Search Copies on Shelf */}
                {activeShelf.copies.length > 3 && (
                  <div style={{ position: 'relative' }}>
                    <Search size={13} style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', color: 'var(--muted)' }} />
                    <input
                      type="text"
                      placeholder="Filter books on this shelf..."
                      value={shelfBookSearch}
                      onChange={(e) => setShelfBookSearch(e.target.value)}
                      style={{
                        width: '100%',
                        padding: '6px 10px 6px 28px',
                        borderRadius: '6px',
                        border: '1px solid var(--border)',
                        background: 'var(--surface)',
                        color: 'var(--text)',
                        fontSize: '12px',
                        outline: 'none',
                      }}
                    />
                  </div>
                )}

                {filteredShelfCopies.length === 0 ? (
                  <div style={{ padding: '24px 0', textAlign: 'center', color: 'var(--muted)', fontSize: '13px' }}>
                    {shelfBookSearch ? 'No books matched your search on this shelf.' : `No books are currently placed on Shelf ${activeShelf.shelfNumber}.`}
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', maxHeight: '360px', overflowY: 'auto' }}>
                    {filteredShelfCopies.map((copy) => (
                      <div
                        key={copy.copyId}
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          padding: '10px 12px',
                          background: 'var(--surface)',
                          border: '1px solid var(--border)',
                          borderRadius: '10px',
                          transition: 'border-color 0.16s ease',
                        }}
                      >
                        <div style={{ flex: 1, minWidth: 0, marginRight: '10px' }}>
                          <strong
                            style={{
                              display: 'block',
                              fontSize: '13px',
                              color: 'var(--text)',
                              fontFamily: 'var(--font-heading)',
                              whiteSpace: 'nowrap',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                            }}
                          >
                            {copy.bookTitle}
                          </strong>
                          <span style={{ fontSize: '11px', color: 'var(--muted)' }}>
                            by {copy.authorName || 'Author'} &bull; {copy.format}
                          </span>
                          <div style={{ display: 'flex', gap: '8px', alignItems: 'center', marginTop: '4px' }}>
                            <button
                              onClick={() => handleCopyBarcode(copy.barcode)}
                              style={{
                                background: 'transparent',
                                border: 'none',
                                padding: 0,
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '3px',
                                fontSize: '10px',
                                fontFamily: 'monospace',
                                color: 'var(--muted)',
                                cursor: 'pointer',
                              }}
                              title="Copy barcode"
                            >
                              {copiedBarcode === copy.barcode ? <Check size={11} color="#10b981" /> : <Copy size={11} />}
                              <span>{copy.barcode}</span>
                            </button>
                            <StatusBadge status={copy.status} />
                          </div>
                        </div>

                        {onSelectBook && (
                          <Button
                            variant="ghost"
                            size="sm"
                            iconLeft={<BookOpen size={13} />}
                            onClick={() => onSelectBook(copy.bookId)}
                          >
                            View
                          </Button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </Card>
    </div>
  );
};
