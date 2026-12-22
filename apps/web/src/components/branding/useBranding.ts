import type React from 'react';
import { useQuery } from '@tanstack/react-query';
import { LibraryBrandingDto } from '@library/contracts';
import { api, withSignal } from '../../api/client';
import { useAuth } from '../../context/AuthContext';

export const brandingKey = (orgId?: string, libraryId?: string) => ['branding', orgId, libraryId];

/** The open library's logo, colour and display name. Undefined until loaded: show its plain name meanwhile. */
export function useBranding(): LibraryBrandingDto | undefined {
  const { currentOrg, currentLibrary } = useAuth();
  const orgId = currentOrg?.organization.organizationId;
  const libraryId = currentLibrary?.libraryId;
  return useQuery({
    queryKey: brandingKey(orgId, libraryId),
    queryFn: ({ signal }) => withSignal(signal, () => api.branding.get(orgId!, libraryId!)),
    enabled: !!orgId && !!libraryId,
    staleTime: 5 * 60_000,
  }).data;
}

/** Gives everything inside an element the library's colour. */
export const brandColours = (accent?: string | null): React.CSSProperties | undefined =>
  accent
    ? ({ '--accent': accent, '--accent-strong': `color-mix(in srgb, ${accent} 78%, #000)` } as React.CSSProperties)
    : undefined;
