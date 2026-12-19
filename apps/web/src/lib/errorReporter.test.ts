import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installErrorReporter, reportError, resetErrorReporter, setErrorContext } from './errorReporter';
import { ApiError } from '../api/network';

describe('errorReporter', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    resetErrorReporter();
    fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  const sentBodies = () => fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body));

  it('sends the error with the page, release and open organization and library', () => {
    setErrorContext({ organizationId: 'org-1', libraryId: 'lib-1' });
    reportError(new TypeError('cannot read title'), 'react');

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/v1/client-errors',
      expect.objectContaining({ method: 'POST', credentials: 'include', keepalive: true }),
    );
    expect(fetchMock.mock.calls[0][1].headers['X-Requested-With']).toBe('libo-web');
    expect(sentBodies()[0]).toMatchObject({
      kind: 'react',
      name: 'TypeError',
      message: 'cannot read title',
      path: window.location.pathname,
      organizationId: 'org-1',
      libraryId: 'lib-1',
    });
  });

  it('sends each distinct error once, and at most 10 per tab', () => {
    const same = new Error('boom');
    reportError(same);
    reportError(same);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 20; i++) reportError(new Error(`different ${i}`));
    expect(fetchMock).toHaveBeenCalledTimes(10);
  });

  it('leaves out API failures, aborted requests and browser noise', () => {
    reportError(new ApiError('Server error', 'http', 500));
    reportError(new DOMException('aborted', 'AbortError'));
    reportError(new Error('ResizeObserver loop completed with undelivered notifications.'));
    reportError('Script error.');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('picks up uncaught errors and unhandled rejections until uninstalled', () => {
    const add = vi.spyOn(window, 'addEventListener');
    const remove = vi.spyOn(window, 'removeEventListener');
    const uninstall = installErrorReporter();
    window.dispatchEvent(new ErrorEvent('error', { error: new Error('uncaught'), message: 'uncaught' }));
    const rejection = new Event('unhandledrejection') as PromiseRejectionEvent;
    Object.assign(rejection, { reason: new Error('rejected') });
    window.dispatchEvent(rejection);
    uninstall();

    expect(sentBodies().map((b) => [b.kind, b.message])).toEqual([
      ['error', 'uncaught'],
      ['unhandledrejection', 'rejected'],
    ]);
    // Every listener it added is removed again. (Firing a real error after uninstalling
    // would reach the test runner's own handler and fail the run.)
    const added = add.mock.calls.filter(([type]) => type === 'error' || type === 'unhandledrejection');
    expect(added).toHaveLength(2);
    for (const [type, listener] of added) expect(remove).toHaveBeenCalledWith(type, listener);
    add.mockRestore();
    remove.mockRestore();
  });

  it('never throws, even if sending fails', () => {
    fetchMock.mockRejectedValue(new Error('offline'));
    expect(() => reportError(new Error('x'))).not.toThrow();
  });
});
