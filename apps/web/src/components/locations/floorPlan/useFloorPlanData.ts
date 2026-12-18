import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, withSignal } from '../../../api/client';
import { ApiError } from '../../../api/network';
import { useAuth } from '../../../context/AuthContext';

export type HeatmapRange = '30d' | '90d' | 'all';

export const floorPlanKey = (orgId?: string, libraryId?: string) => ['floorPlan', orgId, libraryId] as const;

/**
 * Everything the floor plan screen reads, as cached queries. Each request runs once
 * per (floor, rack, range): the old effects re-fetched floors and plans whenever the
 * selection changed the fetch functions they depended on (three requests per visit).
 */
export function useFloorPlanData(opts: {
  selectedFloorId: string | null;
  isEditMode: boolean;
  showHeatmap: boolean;
  heatmapRange: HeatmapRange;
  rackCode: string;
}) {
  const { currentOrg, currentLibrary } = useAuth();
  const orgId = currentOrg?.organization.organizationId;
  const libraryId = currentLibrary?.libraryId;
  const base = floorPlanKey(orgId, libraryId);
  const ready = !!orgId && !!libraryId;
  const queryClient = useQueryClient();

  const floorsQuery = useQuery({
    queryKey: [...base, 'floors'],
    queryFn: ({ signal }) => withSignal(signal, () => api.floorPlan.getFloors(orgId!, libraryId!)),
    enabled: ready,
  });
  const floors = floorsQuery.data ?? [];
  const selectedFloor = floors.find((f) => f.floorId === opts.selectedFloorId) ?? floors[0] ?? null;
  const floorId = selectedFloor?.floorId;

  const planQuery = useQuery({
    queryKey: [...base, 'published', floorId],
    queryFn: async ({ signal }) => {
      try {
        return await withSignal(signal, () => api.floorPlan.getPublishedFloorPlan(orgId!, libraryId!, floorId!));
      } catch (err) {
        // No published version yet (only a draft): an empty map, not an error.
        if (err instanceof ApiError && err.status === 404) return null;
        throw err;
      }
    },
    enabled: ready && !!floorId && !opts.isEditMode,
  });

  const heatmapQuery = useQuery({
    queryKey: [...base, 'heatmap', floorId, opts.heatmapRange],
    queryFn: ({ signal }) =>
      withSignal(signal, () => api.floorPlan.getCirculationHeatmap(orgId!, libraryId!, floorId!, opts.heatmapRange)),
    enabled: ready && !!floorId && opts.showHeatmap && !opts.isEditMode,
  });

  const rackQuery = useQuery({
    queryKey: [...base, 'rack', opts.rackCode],
    queryFn: ({ signal }) => withSignal(signal, () => api.floorPlan.getRackShelves(orgId!, libraryId!, opts.rackCode)),
    enabled: ready && !!opts.rackCode && !opts.isEditMode,
  });

  return {
    orgId,
    libraryId,
    floorsQuery,
    floors,
    selectedFloor,
    planQuery,
    floorPlan: planQuery.data ?? null,
    heatmapQuery,
    heatmapData: heatmapQuery.data ?? null,
    rackQuery,
    rackDetails: rackQuery.data ?? null,
    /** Reload floors, plans, heatmaps and racks (after editing or publishing). */
    refreshAll: () => queryClient.invalidateQueries({ queryKey: base }),
    refreshPlan: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: [...base, 'published'] }),
        queryClient.invalidateQueries({ queryKey: [...base, 'heatmap'] }),
      ]),
  };
}
