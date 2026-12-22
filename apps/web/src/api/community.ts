import {
  AddChildRequest,
  Audience,
  BookWorkDto,
  ChallengesDto,
  ChildLimits,
  CreateEventRequest,
  EventAttendeeDto,
  EventCheckInDto,
  EventsDto,
  EventSignupRequest,
  FamilyDto,
  FeedItemDto,
  LibraryEventDto,
  LinkGuardianRequest,
  MemberFamilyDto,
  MyProfileDto,
  ReaderProfileDto,
  ReaderSummaryDto,
  ReservationDto,
  SaveChallengeRequest,
  SaveMyProfileRequest,
  UpdateEventRequest,
} from '@library/contracts';
import { downloadFile, request } from './client';

/** Apart from client.ts because only screens that load when first opened use these. */
export const eventsApi = {
  coming: (orgId: string, libraryId: string): Promise<EventsDto> =>
    request<EventsDto>(`/organizations/${orgId}/libraries/${libraryId}/events`),
  past: (orgId: string, libraryId: string): Promise<LibraryEventDto[]> =>
    request<LibraryEventDto[]>(`/organizations/${orgId}/libraries/${libraryId}/events/past`),
  create: (orgId: string, libraryId: string, body: CreateEventRequest): Promise<{ sessions: number }> =>
    request<{ sessions: number }>(`/organizations/${orgId}/libraries/${libraryId}/events`, { method: 'POST', body: JSON.stringify(body) }),
  update: (orgId: string, libraryId: string, eventId: string, body: UpdateEventRequest): Promise<void> =>
    request<void>(`/organizations/${orgId}/libraries/${libraryId}/events/${eventId}`, { method: 'PUT', body: JSON.stringify(body) }),
  cancel: (orgId: string, libraryId: string, eventId: string, laterToo: boolean): Promise<void> =>
    request<void>(`/organizations/${orgId}/libraries/${libraryId}/events/${eventId}/cancel`, { method: 'POST', body: JSON.stringify({ laterToo }) }),
  signUp: (orgId: string, libraryId: string, eventId: string, body: EventSignupRequest): Promise<{ going: number; waiting: number }> =>
    request<{ going: number; waiting: number }>(`/organizations/${orgId}/libraries/${libraryId}/events/${eventId}/signups`, { method: 'POST', body: JSON.stringify(body) }),
  withdraw: (orgId: string, libraryId: string, eventId: string, userId: string, laterToo: boolean): Promise<void> =>
    request<void>(`/organizations/${orgId}/libraries/${libraryId}/events/${eventId}/signups/${userId}?laterToo=${laterToo}`, { method: 'DELETE' }),
  attendees: (orgId: string, libraryId: string, eventId: string): Promise<EventAttendeeDto[]> =>
    request<EventAttendeeDto[]>(`/organizations/${orgId}/libraries/${libraryId}/events/${eventId}/attendees`),
  checkIn: (orgId: string, libraryId: string, eventId: string, who: { userId: string } | { cardNumber: string }): Promise<EventCheckInDto> =>
    request<EventCheckInDto>(`/organizations/${orgId}/libraries/${libraryId}/events/${eventId}/check-ins`, { method: 'POST', body: JSON.stringify(who) }),
  undoCheckIn: (orgId: string, libraryId: string, eventId: string, userId: string): Promise<void> =>
    request<void>(`/organizations/${orgId}/libraries/${libraryId}/events/${eventId}/check-ins/${userId}`, { method: 'DELETE' }),
};

export const challengesApi = {
  list: (orgId: string, libraryId: string): Promise<ChallengesDto> =>
    request<ChallengesDto>(`/organizations/${orgId}/libraries/${libraryId}/challenges`),
  create: (orgId: string, libraryId: string, body: SaveChallengeRequest): Promise<{ challengeId: string }> =>
    request<{ challengeId: string }>(`/organizations/${orgId}/libraries/${libraryId}/challenges`, { method: 'POST', body: JSON.stringify(body) }),
  update: (orgId: string, libraryId: string, challengeId: string, body: SaveChallengeRequest): Promise<void> =>
    request<void>(`/organizations/${orgId}/libraries/${libraryId}/challenges/${challengeId}`, { method: 'PUT', body: JSON.stringify(body) }),
  remove: (orgId: string, libraryId: string, challengeId: string): Promise<void> =>
    request<void>(`/organizations/${orgId}/libraries/${libraryId}/challenges/${challengeId}`, { method: 'DELETE' }),
  showMyName: (orgId: string, libraryId: string, challengeId: string, showName: boolean): Promise<void> =>
    request<void>(`/organizations/${orgId}/libraries/${libraryId}/challenges/${challengeId}/my-name`, { method: 'PUT', body: JSON.stringify({ showName }) }),
};

export const profilesApi = {
  readers: (orgId: string, libraryId: string, search: string): Promise<ReaderSummaryDto[]> =>
    request<ReaderSummaryDto[]>(`/organizations/${orgId}/libraries/${libraryId}/profiles?search=${encodeURIComponent(search)}`),
  mine: (orgId: string, libraryId: string): Promise<MyProfileDto> =>
    request<MyProfileDto>(`/organizations/${orgId}/libraries/${libraryId}/profiles/me`),
  saveMine: (orgId: string, libraryId: string, body: SaveMyProfileRequest): Promise<MyProfileDto> =>
    request<MyProfileDto>(`/organizations/${orgId}/libraries/${libraryId}/profiles/me`, { method: 'PUT', body: JSON.stringify(body) }),
  feed: (orgId: string, libraryId: string): Promise<FeedItemDto[]> =>
    request<FeedItemDto[]>(`/organizations/${orgId}/libraries/${libraryId}/profiles/feed`),
  get: (orgId: string, libraryId: string, userId: string): Promise<ReaderProfileDto> =>
    request<ReaderProfileDto>(`/organizations/${orgId}/libraries/${libraryId}/profiles/${userId}`),
  follow: (orgId: string, libraryId: string, userId: string): Promise<void> =>
    request<void>(`/organizations/${orgId}/libraries/${libraryId}/profiles/${userId}/follow`, { method: 'POST' }),
  unfollow: (orgId: string, libraryId: string, userId: string): Promise<void> =>
    request<void>(`/organizations/${orgId}/libraries/${libraryId}/profiles/${userId}/follow`, { method: 'DELETE' }),
};

export const familyApi = {
  get: (orgId: string, libraryId: string): Promise<FamilyDto> =>
    request<FamilyDto>(`/organizations/${orgId}/libraries/${libraryId}/family`),
  people: (orgId: string, libraryId: string): Promise<{ userId: string; name: string }[]> =>
    request<{ userId: string; name: string }[]>(`/organizations/${orgId}/libraries/${libraryId}/family/people`),
  add: (orgId: string, libraryId: string, body: AddChildRequest): Promise<{ userId: string }> =>
    request<{ userId: string }>(`/organizations/${orgId}/libraries/${libraryId}/family`, { method: 'POST', body: JSON.stringify(body) }),
  saveLimits: (orgId: string, libraryId: string, childId: string, body: ChildLimits): Promise<void> =>
    request<void>(`/organizations/${orgId}/libraries/${libraryId}/family/${childId}/limits`, { method: 'PUT', body: JSON.stringify(body) }),
  newCard: (orgId: string, libraryId: string, childId: string): Promise<void> =>
    request<void>(`/organizations/${orgId}/libraries/${libraryId}/family/${childId}/card`, { method: 'POST' }),
  renew: (orgId: string, libraryId: string, childId: string, loanId: string): Promise<{ dueAt: string }> =>
    request<{ dueAt: string }>(`/organizations/${orgId}/libraries/${libraryId}/family/${childId}/loans/${loanId}/renew`, { method: 'POST' }),
  placeHold: (orgId: string, libraryId: string, childId: string, editionId: string): Promise<ReservationDto> =>
    request<ReservationDto>(`/organizations/${orgId}/libraries/${libraryId}/family/${childId}/holds`, { method: 'POST', body: JSON.stringify({ editionId }) }),
  cancelHold: (orgId: string, libraryId: string, childId: string, holdId: string): Promise<void> =>
    request<void>(`/organizations/${orgId}/libraries/${libraryId}/family/${childId}/holds/${holdId}/cancel`, { method: 'POST' }),
  payFine: (orgId: string, libraryId: string, childId: string, fineId: string): Promise<{ newWalletBalance: number }> =>
    request<{ newWalletBalance: number }>(`/organizations/${orgId}/libraries/${libraryId}/family/${childId}/fines/${fineId}/pay`, { method: 'POST' }),
  remove: (orgId: string, libraryId: string, childId: string): Promise<void> =>
    request<void>(`/organizations/${orgId}/libraries/${libraryId}/family/${childId}`, { method: 'DELETE' }),
  download: (orgId: string, libraryId: string, childId: string): Promise<string> =>
    downloadFile(`/organizations/${orgId}/libraries/${libraryId}/family/${childId}/data`, 'child-library-data.json'),
  // For staff
  ofMember: (orgId: string, libraryId: string, userId: string): Promise<MemberFamilyDto> =>
    request<MemberFamilyDto>(`/organizations/${orgId}/libraries/${libraryId}/members/${userId}/family`),
  linkGuardian: (orgId: string, libraryId: string, userId: string, body: LinkGuardianRequest): Promise<void> =>
    request<void>(`/organizations/${orgId}/libraries/${libraryId}/members/${userId}/guardian`, { method: 'POST', body: JSON.stringify(body) }),
  unlinkGuardian: (orgId: string, libraryId: string, userId: string): Promise<void> =>
    request<void>(`/organizations/${orgId}/libraries/${libraryId}/members/${userId}/guardian`, { method: 'DELETE' }),
  giveOwnSignIn: (orgId: string, libraryId: string, userId: string, email: string): Promise<{ token: string }> =>
    request<{ token: string }>(`/organizations/${orgId}/libraries/${libraryId}/members/${userId}/own-sign-in`, { method: 'POST', body: JSON.stringify({ email }) }),
};

export const audienceApi = {
  set: (orgId: string, libraryId: string, bookId: string, audience: Audience | null): Promise<BookWorkDto> =>
    request<BookWorkDto>(`/organizations/${orgId}/libraries/${libraryId}/catalog/${bookId}/audience`, { method: 'PUT', body: JSON.stringify({ audience }) }),
};
