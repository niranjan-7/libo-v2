import React from 'react';

/** The bordered, sideways-scrolling table used on every copy-care tab. */
export const CareTable: React.FC<{ headings: React.ReactNode[]; children: React.ReactNode }> = ({ headings, children }) => (
  <div className="table-responsive care-table">
    <table className="data-table">
      <thead>
        <tr>
          {headings.map((h, i) => (
            <th key={i}>{h}</th>
          ))}
        </tr>
      </thead>
      <tbody>{children}</tbody>
    </table>
  </div>
);

export const CopyCell: React.FC<{ title: string | null; barcode: string; onOpen?: () => void }> = ({ title, barcode, onOpen }) => (
  <td>
    {onOpen ? (
      <button type="button" className="link-button" onClick={onOpen} style={{ fontWeight: 700, textAlign: 'left' }}>
        {title}
      </button>
    ) : (
      title && <strong>{title}</strong>
    )}
    <div style={{ fontFamily: 'monospace', fontSize: '12px', color: 'var(--muted)' }}>{barcode}</div>
  </td>
);
