import { DeskOptionsDto, TrendsDto, UserPreferences } from '@library/contracts';
import { request } from './client';

export const preferencesApi = {
  get: (): Promise<UserPreferences> => request<UserPreferences>(`/account/preferences`),
  save: (change: UserPreferences): Promise<UserPreferences> => request<UserPreferences>(`/account/preferences`, { method: 'PUT', body: JSON.stringify(change) }),
};

export const deskOptionsApi = {
  get: (orgId: string, libraryId: string): Promise<DeskOptionsDto> => request<DeskOptionsDto>(`/organizations/${orgId}/libraries/${libraryId}/desk-options`),
  save: (orgId: string, libraryId: string, body: DeskOptionsDto): Promise<DeskOptionsDto> =>
    request<DeskOptionsDto>(`/organizations/${orgId}/libraries/${libraryId}/desk-options`, { method: 'PUT', body: JSON.stringify(body) }),
};

export const trendsApi = {
  get: (orgId: string, libraryId: string): Promise<TrendsDto> => request<TrendsDto>(`/organizations/${orgId}/libraries/${libraryId}/trends`),
};
