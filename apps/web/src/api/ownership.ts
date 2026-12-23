import { OwnershipOfferDto } from '@library/contracts';
import { request } from './client';

export const ownershipApi = {
  /** Offers this person made or was made */
  offers: (): Promise<OwnershipOfferDto[]> => request<OwnershipOfferDto[]>(`/ownership-offers`),
  offer: (orgId: string, userId: string, password: string, code?: string): Promise<OwnershipOfferDto> =>
    request<OwnershipOfferDto>(`/organizations/${orgId}/ownership-offer`, { method: 'POST', body: JSON.stringify({ userId, password, code }) }),
  /** Takes an own offer back, or declines one */
  withdraw: (orgId: string): Promise<void> => request<void>(`/organizations/${orgId}/ownership-offer`, { method: 'DELETE' }),
  accept: (orgId: string): Promise<void> => request<void>(`/organizations/${orgId}/ownership-offer/accept`, { method: 'POST' }),
};
