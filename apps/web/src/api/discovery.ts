import { BranchCopiesDto, CatalogFacetsDto, CatalogSuggestionDto, SendHereResponse } from '@library/contracts';
import { request } from './client';

export const discoveryApi = {
  facets: (orgId: string, libraryId: string): Promise<CatalogFacetsDto> =>
    request<CatalogFacetsDto>(`/organizations/${orgId}/libraries/${libraryId}/catalog/facets`),
  suggest: (orgId: string, libraryId: string, typed: string): Promise<CatalogSuggestionDto[]> =>
    request<CatalogSuggestionDto[]>(`/organizations/${orgId}/libraries/${libraryId}/catalog/suggestions?q=${encodeURIComponent(typed)}`),
  branches: (orgId: string, libraryId: string, bookId: string): Promise<BranchCopiesDto[]> =>
    request<BranchCopiesDto[]>(`/organizations/${orgId}/libraries/${libraryId}/catalog/${bookId}/branches`),
  sendHere: (orgId: string, libraryId: string, bookId: string, branchId: string, editionId: string): Promise<SendHereResponse> =>
    request<SendHereResponse>(`/organizations/${orgId}/libraries/${libraryId}/catalog/${bookId}/branches/${branchId}/send-here`, {
      method: 'POST',
      body: JSON.stringify({ editionId }),
    }),
};
