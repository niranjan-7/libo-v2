import React from 'react';
import { printOnly } from '../../lib/printOnly';
import { LabelTemplate } from './labelTemplates';

/** Prints what is in .label-print-root and nothing else, at the sheet's real page size with no browser margins. */
export const printLabelSheets = (template: LabelTemplate) => printOnly('printing-labels', `size: ${template.page === 'A4' ? 'A4' : 'letter'}; margin: 0;`);

/** One sheet of stickers; an empty cell leaves its place free. */
export function LabelSheet<T>({ template: t, cells, render }: { template: LabelTemplate; cells: (T | null)[]; render: (label: T) => React.ReactNode }) {
  return (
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
      {cells.map((label, i) => (label ? <React.Fragment key={i}>{render(label)}</React.Fragment> : <div className="copy-label empty" key={i} />))}
    </div>
  );
}
