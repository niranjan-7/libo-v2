import { describe, expect, it, vi, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { CopyLabelsDialog } from './CopyLabelsDialog';

const labels = [
  { barcode: 'CP-00121', title: 'Dune', location: 'F1-RA-S1' },
  { barcode: 'CP-00142', title: 'Emma', location: 'F1-RB-S2' },
];

function printRoot() {
  return document.body.querySelector('.label-print-root') as HTMLElement;
}

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  vi.restoreAllMocks();
});

vi.mock('../branding/useBranding', () => ({ useBranding: () => undefined }));

describe('CopyLabelsDialog', () => {
  it('lays every label out in the print sheets', () => {
    render(<CopyLabelsDialog isOpen onClose={() => {}} labels={labels} libraryName="Main" />);
    const root = printRoot();
    expect(within(root).getAllByTestId('copy-label')).toHaveLength(2);
    expect(within(root).getByRole('img', { name: 'Barcode CP-00121', hidden: true })).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: /Print 2 labels/ }).disabled).toBe(false);
  });

  it('repeats labels per copy and starts at the chosen position', () => {
    render(<CopyLabelsDialog isOpen onClose={() => {}} labels={labels} />);
    fireEvent.change(screen.getByLabelText('Labels per copy'), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText('Start at position'), { target: { value: '21' } });

    // 21-label sheet: position 21 is the last cell, so 1 label on sheet one and 3 on sheet two.
    const sheets = printRoot().querySelectorAll('.label-sheet');
    expect(sheets).toHaveLength(2);
    expect(within(sheets[0] as HTMLElement).getAllByTestId('copy-label')).toHaveLength(1);
    expect(within(sheets[1] as HTMLElement).getAllByTestId('copy-label')).toHaveLength(3);
    expect(screen.getByRole('button', { name: /Print 4 labels/ })).toBeTruthy();
  });

  it('remembers the chosen sheet template', () => {
    const { unmount } = render(<CopyLabelsDialog isOpen onClose={() => {}} labels={labels} />);
    fireEvent.change(screen.getByLabelText('Label sheet'), { target: { value: 'letter-30' } });
    unmount();
    render(<CopyLabelsDialog isOpen onClose={() => {}} labels={labels} />);
    expect(screen.getByLabelText<HTMLSelectElement>('Label sheet').value).toBe('letter-30');
  });

  it('prints only the labels at the sheet page size, then cleans up', () => {
    let duringPrint: { printing: boolean; pageRule: string } | null = null;
    vi.spyOn(window, 'print').mockImplementation(() => {
      duringPrint = {
        printing: document.body.classList.contains('printing-labels'),
        pageRule: Array.from(document.head.querySelectorAll('style')).map((s) => s.textContent).join(''),
      };
      window.dispatchEvent(new Event('afterprint'));
    });
    render(<CopyLabelsDialog isOpen onClose={() => {}} labels={labels} />);
    fireEvent.click(screen.getByRole('button', { name: /Print 2 labels/ }));

    expect(duringPrint).toEqual({ printing: true, pageRule: expect.stringContaining('size: A4') });
    expect(document.body.classList.contains('printing-labels')).toBe(false);
    expect(document.head.innerHTML).not.toContain('@page');
  });

  it('removes the print sheets when closed', () => {
    const { rerender } = render(<CopyLabelsDialog isOpen onClose={() => {}} labels={labels} />);
    expect(printRoot()).not.toBeNull();
    rerender(<CopyLabelsDialog isOpen={false} onClose={() => {}} labels={labels} />);
    expect(printRoot()).toBeNull();
  });
});
