import {
  BlindDateDto,
  BookNoteDto,
  CheckInIssueRequest,
  DonationDto,
  OfferDonationRequest,
  OverdueBroadcastDto,
  PeriodicalDto,
  ReferenceRules,
  ReferenceSuggestionsDto,
  SaveBookNoteRequest,
  SavePeriodicalRequest,
  SaveShiftRequest,
  SeatsDto,
  SeatSettings,
  ShelfPageDto,
  ShiftsDto,
  StaffBlindDateDto,
  VolunteerHoursDto,
  YearReviewDto,
} from '@library/contracts';
import { downloadFile, request } from './client';

export const referenceApi = {
  list: (orgId: string, libraryId: string): Promise<ReferenceSuggestionsDto> =>
    request<ReferenceSuggestionsDto>(`/organizations/${orgId}/libraries/${libraryId}/reference-suggestions`),
  saveRules: (orgId: string, libraryId: string, rules: ReferenceRules): Promise<ReferenceSuggestionsDto> =>
    request<ReferenceSuggestionsDto>(`/organizations/${orgId}/libraries/${libraryId}/reference-suggestions/rules`, { method: 'PUT', body: JSON.stringify(rules) }),
  dismiss: (orgId: string, libraryId: string, copyId: string): Promise<void> =>
    request<void>(`/organizations/${orgId}/libraries/${libraryId}/reference-suggestions/${copyId}/dismiss`, { method: 'POST' }),
};

export const shelvesApi = {
  get: (orgId: string, libraryId: string, shelfId: string): Promise<ShelfPageDto> =>
    request<ShelfPageDto>(`/organizations/${orgId}/libraries/${libraryId}/shelves/${shelfId}`),
};

export const periodicalsApi = {
  list: (orgId: string, libraryId: string): Promise<PeriodicalDto[]> =>
    request<PeriodicalDto[]>(`/organizations/${orgId}/libraries/${libraryId}/periodicals`),
  create: (orgId: string, libraryId: string, body: SavePeriodicalRequest): Promise<{ periodicalId: string }> =>
    request<{ periodicalId: string }>(`/organizations/${orgId}/libraries/${libraryId}/periodicals`, { method: 'POST', body: JSON.stringify(body) }),
  update: (orgId: string, libraryId: string, id: string, body: SavePeriodicalRequest): Promise<void> =>
    request<void>(`/organizations/${orgId}/libraries/${libraryId}/periodicals/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  end: (orgId: string, libraryId: string, id: string): Promise<void> =>
    request<void>(`/organizations/${orgId}/libraries/${libraryId}/periodicals/${id}/end`, { method: 'POST' }),
  checkIn: (orgId: string, libraryId: string, id: string, body: CheckInIssueRequest): Promise<{ barcodes: string[] }> =>
    request<{ barcodes: string[] }>(`/organizations/${orgId}/libraries/${libraryId}/periodicals/${id}/issues`, { method: 'POST', body: JSON.stringify(body) }),
  markMissing: (orgId: string, libraryId: string, id: string): Promise<void> =>
    request<void>(`/organizations/${orgId}/libraries/${libraryId}/periodicals/${id}/missing`, { method: 'POST' }),
};

export const notesApi = {
  all: (orgId: string, libraryId: string): Promise<BookNoteDto[]> =>
    request<BookNoteDto[]>(`/organizations/${orgId}/libraries/${libraryId}/book-notes`),
  ofBook: (orgId: string, libraryId: string, bookId: string): Promise<BookNoteDto[]> =>
    request<BookNoteDto[]>(`/organizations/${orgId}/libraries/${libraryId}/book-notes?bookId=${bookId}`),
  add: (orgId: string, libraryId: string, bookId: string, note: SaveBookNoteRequest): Promise<BookNoteDto> =>
    request<BookNoteDto>(`/organizations/${orgId}/libraries/${libraryId}/book-notes`, { method: 'POST', body: JSON.stringify({ bookId, ...note }) }),
  update: (orgId: string, libraryId: string, id: string, note: SaveBookNoteRequest): Promise<BookNoteDto> =>
    request<BookNoteDto>(`/organizations/${orgId}/libraries/${libraryId}/book-notes/${id}`, { method: 'PUT', body: JSON.stringify(note) }),
  remove: (orgId: string, libraryId: string, id: string): Promise<void> =>
    request<void>(`/organizations/${orgId}/libraries/${libraryId}/book-notes/${id}`, { method: 'DELETE' }),
  download: (orgId: string, libraryId: string, format: 'csv' | 'txt'): Promise<string> =>
    downloadFile(`/organizations/${orgId}/libraries/${libraryId}/book-notes/export?format=${format}`, `my-quotes-and-notes.${format}`),
};

export const yearReviewApi = {
  get: (orgId: string, libraryId: string, year?: number): Promise<YearReviewDto> => {
    const query = year ? `year=${year}` : '';
    return request<YearReviewDto>(`/organizations/${orgId}/libraries/${libraryId}/reading/review?${query}`);
  },
};

export const donationsApi = {
  mine: (orgId: string, libraryId: string): Promise<DonationDto[]> =>
    request<DonationDto[]>(`/organizations/${orgId}/libraries/${libraryId}/donations/mine`),
  all: (orgId: string, libraryId: string): Promise<DonationDto[]> =>
    request<DonationDto[]>(`/organizations/${orgId}/libraries/${libraryId}/donations`),
  offer: (orgId: string, libraryId: string, body: OfferDonationRequest): Promise<void> =>
    request<void>(`/organizations/${orgId}/libraries/${libraryId}/donations`, { method: 'POST', body: JSON.stringify(body) }),
  takeBack: (orgId: string, libraryId: string, id: string): Promise<void> =>
    request<void>(`/organizations/${orgId}/libraries/${libraryId}/donations/${id}`, { method: 'DELETE' }),
  decide: (orgId: string, libraryId: string, id: string, accept: boolean, note: string): Promise<void> =>
    request<void>(`/organizations/${orgId}/libraries/${libraryId}/donations/${id}/decide`, { method: 'POST', body: JSON.stringify({ accept, note }) }),
};

export const shiftsApi = {
  list: (orgId: string, libraryId: string): Promise<ShiftsDto> =>
    request<ShiftsDto>(`/organizations/${orgId}/libraries/${libraryId}/shifts`),
  volunteers: (orgId: string, libraryId: string): Promise<VolunteerHoursDto[]> =>
    request<VolunteerHoursDto[]>(`/organizations/${orgId}/libraries/${libraryId}/shifts/volunteers`),
  create: (orgId: string, libraryId: string, body: SaveShiftRequest): Promise<{ shiftId: string }> =>
    request<{ shiftId: string }>(`/organizations/${orgId}/libraries/${libraryId}/shifts`, { method: 'POST', body: JSON.stringify(body) }),
  cancel: (orgId: string, libraryId: string, id: string): Promise<void> =>
    request<void>(`/organizations/${orgId}/libraries/${libraryId}/shifts/${id}/cancel`, { method: 'POST' }),
  ask: (orgId: string, libraryId: string, id: string): Promise<void> =>
    request<void>(`/organizations/${orgId}/libraries/${libraryId}/shifts/${id}/signup`, { method: 'POST' }),
  withdraw: (orgId: string, libraryId: string, id: string): Promise<void> =>
    request<void>(`/organizations/${orgId}/libraries/${libraryId}/shifts/${id}/signup`, { method: 'DELETE' }),
  answer: (orgId: string, libraryId: string, id: string, userId: string, body: { status: 'APPROVED' | 'DECLINED' } | { attended: boolean }): Promise<void> =>
    request<void>(`/organizations/${orgId}/libraries/${libraryId}/shifts/${id}/people/${userId}`, { method: 'POST', body: JSON.stringify(body) }),
};

export const seatsApi = {
  get: (orgId: string, libraryId: string): Promise<SeatsDto> =>
    request<SeatsDto>(`/organizations/${orgId}/libraries/${libraryId}/seats`),
  save: (orgId: string, libraryId: string, body: SeatSettings): Promise<SeatsDto> =>
    request<SeatsDto>(`/organizations/${orgId}/libraries/${libraryId}/seats/settings`, { method: 'PUT', body: JSON.stringify(body) }),
  change: (orgId: string, libraryId: string, roomId: string, change: 1 | -1): Promise<SeatsDto> =>
    request<SeatsDto>(`/organizations/${orgId}/libraries/${libraryId}/seats/${roomId}`, { method: 'POST', body: JSON.stringify({ change }) }),
};

export const overdueMessageApi = {
  preview: (orgId: string, libraryId: string): Promise<OverdueBroadcastDto> =>
    request<OverdueBroadcastDto>(`/organizations/${orgId}/libraries/${libraryId}/overdue-broadcast`),
  send: (orgId: string, libraryId: string, message: string): Promise<OverdueBroadcastDto> =>
    request<OverdueBroadcastDto>(`/organizations/${orgId}/libraries/${libraryId}/overdue-broadcast`, { method: 'POST', body: JSON.stringify({ message }) }),
};

export const blindDatesApi = {
  list: (orgId: string, libraryId: string): Promise<BlindDateDto[]> =>
    request<BlindDateDto[]>(`/organizations/${orgId}/libraries/${libraryId}/blind-dates`),
  all: (orgId: string, libraryId: string): Promise<StaffBlindDateDto[]> =>
    request<StaffBlindDateDto[]>(`/organizations/${orgId}/libraries/${libraryId}/blind-dates/all`),
  add: (orgId: string, libraryId: string, body: { barcode: string; teaser: string; genre: string }): Promise<{ number: number }> =>
    request<{ number: number }>(`/organizations/${orgId}/libraries/${libraryId}/blind-dates`, { method: 'POST', body: JSON.stringify(body) }),
  remove: (orgId: string, libraryId: string, id: string): Promise<void> =>
    request<void>(`/organizations/${orgId}/libraries/${libraryId}/blind-dates/${id}`, { method: 'DELETE' }),
};
