import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, withSignal } from '../../../api/client';
import { useAuth } from '../../../context/AuthContext';

export type LoanFilter = 'all' | 'ACTIVE' | 'DUE_TODAY' | 'OVERDUE' | 'RETURNED';
export type ReservationFilter = 'all' | 'WAITLISTED' | 'ALLOCATED' | 'READY_FOR_PICKUP';
export type FineFilter = 'all' | 'UNPAID' | 'PAID' | 'WAIVED';

/** Every circulation query for one library starts with this key, so one invalidate refreshes the desk. */
export const circulationKey = (orgId?: string, libraryId?: string) => ['circulation', orgId, libraryId] as const;

export function useDeskIds() {
  const { currentOrg, currentLibrary } = useAuth();
  return { orgId: currentOrg?.organization.organizationId, libraryId: currentLibrary?.libraryId };
}

export function useCirculationStats() {
  const { orgId, libraryId } = useDeskIds();
  return useQuery({
    queryKey: [...circulationKey(orgId, libraryId), 'stats'],
    queryFn: ({ signal }) => withSignal(signal, () => api.circulation.getStats(orgId!, libraryId!)),
    enabled: !!orgId && !!libraryId,
  });
}

export function useCirculationPolicy() {
  const { orgId, libraryId } = useDeskIds();
  return useQuery({
    queryKey: [...circulationKey(orgId, libraryId), 'policy'],
    queryFn: ({ signal }) => withSignal(signal, () => api.circulation.getPolicy(orgId!, libraryId!)),
    enabled: !!orgId && !!libraryId,
    staleTime: 5 * 60_000, // changes rarely
  });
}

export function useLoans(search: string, status: LoanFilter, enabled = true) {
  const { orgId, libraryId } = useDeskIds();
  return useQuery({
    queryKey: [...circulationKey(orgId, libraryId), 'loans', { search, status }],
    queryFn: ({ signal }) =>
      withSignal(signal, () =>
        api.circulation.getLoans(orgId!, libraryId!, {
          search: search || undefined,
          ...(status === 'DUE_TODAY' ? { dueToday: true } : { status: status !== 'all' ? status : undefined }),
          limit: 100,
        }),
      ),
    enabled: enabled && !!orgId && !!libraryId,
    // Keep showing the previous results while a new search loads, instead of flashing a spinner.
    placeholderData: keepPreviousData,
  });
}

export function useReservations(status: ReservationFilter, enabled = true) {
  const { orgId, libraryId } = useDeskIds();
  return useQuery({
    queryKey: [...circulationKey(orgId, libraryId), 'reservations', { status }],
    queryFn: ({ signal }) =>
      withSignal(signal, () =>
        api.circulation.getReservations(orgId!, libraryId!, {
          status: status !== 'all' ? status : undefined,
          limit: 100,
        }),
      ),
    enabled: enabled && !!orgId && !!libraryId,
    placeholderData: keepPreviousData,
  });
}

export function useFines(status: FineFilter, enabled = true) {
  const { orgId, libraryId } = useDeskIds();
  return useQuery({
    queryKey: [...circulationKey(orgId, libraryId), 'fines', { status }],
    queryFn: ({ signal }) =>
      withSignal(signal, () =>
        api.fines.getFines(orgId!, libraryId!, { status: status !== 'all' ? status : undefined, limit: 100 }),
      ),
    enabled: enabled && !!orgId && !!libraryId,
    placeholderData: keepPreviousData,
  });
}

export function useWaiverRequests(enabled = true) {
  const { orgId, libraryId } = useDeskIds();
  return useQuery({
    queryKey: [...circulationKey(orgId, libraryId), 'waiverRequests'],
    queryFn: ({ signal }) => withSignal(signal, () => api.fines.getWaiverRequests(orgId!, libraryId!)),
    enabled: enabled && !!orgId && !!libraryId,
  });
}

export function useAuditLogs(enabled = true) {
  const { orgId, libraryId } = useDeskIds();
  return useQuery({
    queryKey: [...circulationKey(orgId, libraryId), 'audit'],
    queryFn: ({ signal }) =>
      withSignal(signal, () => api.auditLogs.getAuditLogs(orgId!, libraryId!, { limit: 50 })),
    enabled: enabled && !!orgId && !!libraryId,
  });
}

/** After any desk action: refresh everything circulation-related for this library (and inventory, which shows copy status). */
export function useRefreshDesk() {
  const queryClient = useQueryClient();
  const { orgId, libraryId } = useDeskIds();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: circulationKey(orgId, libraryId) }),
      queryClient.invalidateQueries({ queryKey: ['inventory', orgId, libraryId] }),
      queryClient.invalidateQueries({ queryKey: ['copyCare', orgId, libraryId] }),
    ]);
}
