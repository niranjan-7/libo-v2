import React from 'react';
import { UseQueryResult } from '@tanstack/react-query';
import { ErrorState, LoadingState } from './StateIndicators';

/**
 * Loading / error handling for one section of a page. Only this section waits or
 * fails; the rest of the page stays usable. Once data has loaded, a background
 * refresh keeps showing it (with a quiet "Updating…" hint) instead of a spinner.
 */
export function SectionStatus<T>({
  query,
  loadingMessage,
  children,
}: {
  query: UseQueryResult<T>;
  loadingMessage: string;
  children: (data: T) => React.ReactNode;
}) {
  if (query.data === undefined) {
    if (query.isError) {
      return (
        <ErrorState
          title="This section didn't load"
          message={(query.error as Error)?.message}
          onRetry={() => query.refetch()}
        />
      );
    }
    return <LoadingState message={loadingMessage} />;
  }
  return (
    <div aria-busy={query.isFetching} style={{ position: 'relative' }}>
      {query.isError && (
        <div role="alert" className="section-stale-note">
          Couldn't refresh: {(query.error as Error)?.message} Showing the last loaded data.{' '}
          <button type="button" className="link-button" onClick={() => query.refetch()}>
            Try again
          </button>
        </div>
      )}
      {query.isFetching && !query.isError && (
        <div className="section-updating" aria-live="polite">
          Updating…
        </div>
      )}
      <div style={{ opacity: query.isPlaceholderData ? 0.6 : 1, transition: 'opacity 120ms' }}>
        {children(query.data)}
      </div>
    </div>
  );
}
