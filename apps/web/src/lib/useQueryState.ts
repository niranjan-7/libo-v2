import { QueryKey, UseQueryOptions, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';

type Updater<T> = T | ((prev: T) => T);

/**
 * A cached query that a screen can also edit in place, like useState: `setData` writes
 * to the query cache, so local updates after an action (a new review, a vote, a
 * removed item) show at once and survive leaving and coming back.
 *
 *   const { data: reviews, setData: setReviews, query } = useQueryState({ queryKey, queryFn, fallback: [] });
 */
export function useQueryState<T>(
  options: Omit<UseQueryOptions<T, Error, T, QueryKey>, 'queryKey'> & { queryKey: QueryKey; fallback: T },
) {
  const { fallback, ...queryOptions } = options;
  const queryClient = useQueryClient();
  const query = useQuery(queryOptions);
  const key = JSON.stringify(options.queryKey);

  const setData = useCallback(
    (updater: Updater<T>) =>
      queryClient.setQueryData<T>(options.queryKey, (prev) =>
        typeof updater === 'function' ? (updater as (p: T) => T)(prev === undefined ? fallback : prev) : updater,
      ),
    // The key's contents, not its array identity, decide which cache entry to write.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [queryClient, key],
  );

  // Only "not loaded yet" falls back; null is a real answer (e.g. "no card").
  return { query, data: query.data === undefined ? fallback : query.data, setData };
}
