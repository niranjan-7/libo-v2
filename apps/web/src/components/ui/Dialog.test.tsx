import { afterEach, describe, expect, it, vi } from 'vitest';
import React, { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Dialog } from './Dialog';

/** Checkout-style dialog that can open a second dialog (like the camera scanner) on top. */
const Stacked: React.FC<{ onOuterClose: () => void }> = ({ onOuterClose }) => {
  const [inner, setInner] = useState(false);
  return (
    <Dialog isOpen onClose={onOuterClose} title="Outer">
      <button onClick={() => setInner(true)}>open inner</button>
      <Dialog isOpen={inner} onClose={() => setInner(false)} title="Inner">
        inner body
      </Dialog>
    </Dialog>
  );
};

describe('Dialog stacking', () => {
  afterEach(cleanup);

  it('Escape closes only the topmost dialog', () => {
    const onOuterClose = vi.fn();
    render(<Stacked onOuterClose={onOuterClose} />);
    fireEvent.click(screen.getByText('open inner'));
    expect(screen.getByText('Inner')).toBeTruthy();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByText('Inner')).toBeNull();
    expect(onOuterClose).not.toHaveBeenCalled();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onOuterClose).toHaveBeenCalledTimes(1);
  });

  it('keeps the page scroll-locked until the last dialog closes', () => {
    const { unmount } = render(<Stacked onOuterClose={vi.fn()} />);
    fireEvent.click(screen.getByText('open inner'));
    fireEvent.keyDown(window, { key: 'Escape' }); // inner closes
    expect(document.body.style.overflow).toBe('hidden');
    unmount(); // outer goes away
    expect(document.body.style.overflow).toBe('');
  });
});
