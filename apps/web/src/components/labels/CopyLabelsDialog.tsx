import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Printer } from 'lucide-react';
import { Dialog } from '../ui/Dialog';
import { Button } from '../ui/Button';
import { FormField, Select, TextInput } from '../ui/Input';
import { useBranding } from '../branding/useBranding';
import { BarcodeSvg } from './BarcodeSvg';
import {
  LABEL_TEMPLATES,
  LabelData,
  LabelTemplate,
  labelsPerSheet,
  paginateLabels,
} from './labelTemplates';

const TEMPLATE_STORAGE_KEY = 'libo.labelTemplate';
const PRINTING_CLASS = 'printing-labels';

interface CopyLabelsDialogProps {
  isOpen: boolean;
  onClose: () => void;
  labels: LabelData[];
  libraryName?: string;
}

function initialTemplateId(): string {
  try {
    const saved = window.localStorage.getItem(TEMPLATE_STORAGE_KEY);
    if (saved && LABEL_TEMPLATES.some((t) => t.id === saved)) return saved;
  } catch {
    // Storage unavailable; fall back to the default.
  }
  return LABEL_TEMPLATES[0].id;
}

/** Prints copy barcode labels onto a sticker sheet, with a preview of the first sheet. */
export const CopyLabelsDialog: React.FC<CopyLabelsDialogProps> = ({ isOpen, onClose, labels, libraryName }) => {
  const branding = useBranding();
  const brand = { name: branding?.displayName ?? libraryName, logo: branding?.logo };
  const [templateId, setTemplateId] = useState(initialTemplateId);
  const [startPosition, setStartPosition] = useState(1);
  const [labelsPerCopy, setLabelsPerCopy] = useState(1);

  const template = LABEL_TEMPLATES.find((t) => t.id === templateId) ?? LABEL_TEMPLATES[0];
  const perSheet = labelsPerSheet(template);

  useEffect(() => {
    setStartPosition((p) => Math.min(p, perSheet));
  }, [perSheet]);

  const sheets = useMemo(() => {
    const repeated = labels.flatMap((label) => Array<LabelData>(labelsPerCopy).fill(label));
    return paginateLabels(repeated, perSheet, startPosition - 1);
  }, [labels, labelsPerCopy, perSheet, startPosition]);

  const labelCount = labels.length * labelsPerCopy;

  const chooseTemplate = (id: string) => {
    setTemplateId(id);
    try {
      window.localStorage.setItem(TEMPLATE_STORAGE_KEY, id);
    } catch {
      // Not remembered; harmless.
    }
  };

  const print = () => {
    // Only the label sheets print, at the sheet's real page size with no browser margins.
    const pageStyle = document.createElement('style');
    pageStyle.textContent = `@page { size: ${template.page === 'A4' ? 'A4' : 'letter'}; margin: 0; }`;
    document.head.appendChild(pageStyle);
    document.body.classList.add(PRINTING_CLASS);
    const cleanup = () => {
      document.body.classList.remove(PRINTING_CLASS);
      pageStyle.remove();
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    window.print();
    // Browsers that block in print() have finished by now; afterprint covers the rest.
    if (!document.body.classList.contains(PRINTING_CLASS)) return;
    setTimeout(cleanup, 0);
  };

  const previewScale = 0.42;

  return (
    <>
      <Dialog
        isOpen={isOpen}
        onClose={onClose}
        size="xl"
        icon={<Printer size={20} />}
        title="Print copy labels"
        description={`${labels.length} ${labels.length === 1 ? 'copy' : 'copies'} · ${labelCount} ${
          labelCount === 1 ? 'label' : 'labels'
        } on ${sheets.length} ${sheets.length === 1 ? 'sheet' : 'sheets'}`}
        footer={
          <>
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button variant="primary" onClick={print} disabled={labels.length === 0} iconLeft={<Printer size={14} />}>
              Print {labelCount} {labelCount === 1 ? 'label' : 'labels'}
            </Button>
          </>
        }
      >
        <div className="label-print-options">
          <FormField label="Label sheet" htmlFor="label-template">
            <Select
              id="label-template"
              value={template.id}
              onChange={(e: React.ChangeEvent<HTMLSelectElement>) => chooseTemplate(e.target.value)}
              options={LABEL_TEMPLATES.map((t) => ({ value: t.id, label: t.name }))}
            />
          </FormField>
          <FormField label="Start at position" htmlFor="label-start" hint={`1–${perSheet}, to reuse a partly used sheet`}>
            <TextInput
              id="label-start"
              type="number"
              min={1}
              max={perSheet}
              value={startPosition}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                const n = Number(e.target.value);
                if (Number.isFinite(n)) setStartPosition(Math.min(Math.max(1, Math.floor(n)), perSheet));
              }}
            />
          </FormField>
          <FormField label="Labels per copy" htmlFor="label-repeat" hint="e.g. 2 for spine and inside cover">
            <Select
              id="label-repeat"
              value={String(labelsPerCopy)}
              onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setLabelsPerCopy(Number(e.target.value))}
              options={[1, 2, 3].map((n) => ({ value: String(n), label: String(n) }))}
            />
          </FormField>
        </div>

        <p className="label-print-hint">
          Print at 100% scale (turn off “Fit to page”) so labels line up with the sheet.
        </p>

        <div
          className="label-preview"
          style={{ width: `${template.pageWidth * previewScale}mm`, height: `${template.pageHeight * previewScale}mm` }}
          aria-label="Preview of the first sheet"
        >
          <div style={{ transform: `scale(${previewScale})`, transformOrigin: 'top left' }}>
            <LabelSheet template={template} cells={sheets[0] ?? []} brand={brand} />
          </div>
        </div>
        {sheets.length > 1 && (
          <p className="label-print-hint">Showing sheet 1 of {sheets.length}.</p>
        )}
      </Dialog>

      {isOpen &&
        createPortal(
          <div className="label-print-root" aria-hidden="true">
            {sheets.map((cells, i) => (
              <LabelSheet key={i} template={template} cells={cells} brand={brand} />
            ))}
          </div>,
          document.body,
        )}
    </>
  );
};

interface LabelSheetProps {
  template: LabelTemplate;
  cells: (LabelData | null)[];
  brand: { name?: string; logo?: string | null };
}

const LabelSheet: React.FC<LabelSheetProps> = ({ template: t, cells, brand }) => (
  <div
    className="label-sheet"
    style={{
      width: `${t.pageWidth}mm`,
      height: `${t.pageHeight}mm`,
      paddingTop: `${t.marginTop}mm`,
      paddingLeft: `${t.marginLeft}mm`,
      gridTemplateColumns: `repeat(${t.columns}, ${t.labelWidth}mm)`,
      gridAutoRows: `${t.labelHeight}mm`,
      columnGap: `${t.gapX}mm`,
      rowGap: `${t.gapY}mm`,
    }}
  >
    {cells.map((label, i) =>
      label ? (
        <div className="copy-label" key={i} data-testid="copy-label">
          <div className="copy-label-meta">
            <span className="copy-label-title">{label.title}</span>
            {brand.name && (
              <span className="copy-label-library">
                {brand.logo && <img src={brand.logo} alt="" />}
                {brand.name}
              </span>
            )}
          </div>
          <BarcodeSvg value={label.barcode} height={t.labelHeight < 30 ? '9mm' : '13mm'} />
          <div className="copy-label-footer">
            <span className="copy-label-code">{label.barcode}</span>
            {label.location && <span className="copy-label-location">{label.location}</span>}
          </div>
        </div>
      ) : (
        <div className="copy-label empty" key={i} />
      ),
    )}
  </div>
);
