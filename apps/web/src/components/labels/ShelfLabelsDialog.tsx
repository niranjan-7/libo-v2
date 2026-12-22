import React, { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import { Printer } from 'lucide-react';
import { api, withSignal } from '../../api/client';
import { useDeskIds } from '../circulation/desk/queries';
import { cardQrDataUrl } from '../library-card/cardQr';
import { paths } from '../shell/navigation';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { FormField, Select, TextInput } from '../ui/Input';
import { SectionStatus } from '../ui/SectionStatus';
import { LabelSheet, printLabelSheets } from './LabelSheet';
import { LABEL_TEMPLATES, labelsPerSheet, paginateLabels } from './labelTemplates';

interface ShelfLabel {
  code: string;
  name: string;
  qr: string;
}

const ShelfSticker: React.FC<{ label: ShelfLabel }> = ({ label }) => (
  <div className="copy-label shelf-label" data-testid="shelf-label">
    <img src={label.qr} alt="" />
    <div>
      <strong>{label.code}</strong>
      <span>{label.name}</span>
      <small>Scan to see what is on this shelf</small>
    </div>
  </div>
);

/** A QR sticker for each shelf, which opens that shelf's page. */
export const ShelfLabelsDialog: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const { orgId, libraryId } = useDeskIds();
  const [templateId, setTemplateId] = useState(LABEL_TEMPLATES[0].id);
  const [only, setOnly] = useState('');
  const template = LABEL_TEMPLATES.find((t) => t.id === templateId)!;
  const query = useQuery({
    queryKey: ['shelves', orgId, libraryId, 'labels'],
    queryFn: ({ signal }) =>
      withSignal(signal, async () => {
        const shelves = await api.inventory.getShelves(orgId!, libraryId!);
        return Promise.all(
          shelves.map(async (s): Promise<ShelfLabel> => ({
            code: s.code,
            name: s.name,
            qr: await cardQrDataUrl(`${window.location.origin}${paths.shelf(libraryId!, s.locationId)}`),
          })),
        );
      }),
  });
  const labels = useMemo(() => (query.data ?? []).filter((l) => l.code.toLowerCase().startsWith(only.trim().toLowerCase())), [query.data, only]);
  const sheets = paginateLabels(labels, labelsPerSheet(template));
  const scale = 0.42;

  return (
    <>
      <Dialog
        isOpen
        onClose={onClose}
        size="xl"
        icon={<Printer size={20} />}
        title="Print shelf labels"
        description="Readers scan the code to see what belongs on a shelf, what is on loan and what others think of it."
        footer={
          <>
            <Button onClick={onClose}>Cancel</Button>
            <Button variant="primary" disabled={labels.length === 0} iconLeft={<Printer size={14} />} onClick={() => printLabelSheets(template)}>
              Print {labels.length} {labels.length === 1 ? 'label' : 'labels'}
            </Button>
          </>
        }
      >
        <div className="label-print-options">
          <FormField label="Label sheet" htmlFor="shelf-template">
            <Select id="shelf-template" value={templateId} onChange={(e) => setTemplateId(e.target.value)} options={LABEL_TEMPLATES.map((t) => ({ value: t.id, label: t.name }))} />
          </FormField>
          <FormField label="Only shelves starting with" hint="For example F1-RA" htmlFor="shelf-only">
            <TextInput id="shelf-only" value={only} onChange={(e) => setOnly(e.target.value)} />
          </FormField>
        </div>
        <p className="label-print-hint">Print at 100% scale (turn off “Fit to page”) so labels line up with the sheet.</p>
        <SectionStatus query={query} loadingMessage="Making the codes...">
          {() =>
            labels.length === 0 ? (
              <p className="home-empty">No shelves to print. Shelves are made on the floor plan.</p>
            ) : (
              <div className="label-preview" style={{ width: `${template.pageWidth * scale}mm`, height: `${template.pageHeight * scale}mm` }} aria-label="Preview of the first sheet">
                <div style={{ transform: `scale(${scale})`, transformOrigin: 'top left' }}>
                  <LabelSheet template={template} cells={sheets[0]} render={(label) => <ShelfSticker label={label} />} />
                </div>
              </div>
            )
          }
        </SectionStatus>
      </Dialog>
      {createPortal(
        <div className="label-print-root" aria-hidden="true">
          {sheets.map((cells, i) => (
            <LabelSheet key={i} template={template} cells={cells} render={(label) => <ShelfSticker label={label} />} />
          ))}
        </div>,
        document.body,
      )}
    </>
  );
};
