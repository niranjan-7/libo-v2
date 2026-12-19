import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import * as reporter from '../../lib/errorReporter';
import { ErrorBoundary } from './ErrorBoundary';

let shouldThrow = true;
const Page = () => {
  if (shouldThrow) throw new Error('render failed');
  return <p>Page content</p>;
};

describe('ErrorBoundary', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('reports a crashed page, shows a way back, and can try again', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined); // React logs caught errors
    const report = vi.spyOn(reporter, 'reportError').mockImplementation(() => undefined);
    shouldThrow = true;
    render(
      <ErrorBoundary>
        <Page />
      </ErrorBoundary>,
    );

    expect(screen.getByRole('alert').textContent).toContain('This page stopped working');
    expect(report).toHaveBeenCalledWith(expect.objectContaining({ message: 'render failed' }), 'react');

    shouldThrow = false;
    fireEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(screen.getByText('Page content')).toBeTruthy();
  });
});
