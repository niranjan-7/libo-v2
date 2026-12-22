import {
  AccountDeletionDto,
  ForgotPasswordResponse,
  LoginResponse,
  RecoveryCodesDto,
  SecurityDto,
  TwoFactorSetupDto,
  BranchAvailabilityDto,
  CreateSuggestionRequest,
  CreateSuggestionResponse,
  DecideSuggestionRequest,
  KioskCheckoutDto,
  KioskDto,
  KioskReaderDto,
  KioskSessionDto,
  PurchaseSuggestionDto,
  ReceiveTransferRequest,
  ReceiveTransferResponse,
  RequestTransferRequest,
  SendCopyRequest,
  TransferDto,
  TransfersResponse,
  CreateReportScheduleRequest,
  ReportKind,
  ReportScheduleDto,
  ReportSchedulesResponse,
  SavedSearchCriteria,
  SavedSearchDto,
  SavedSearchesResponse,
  CompleteStocktakeRequest,
  ConditionAlertDto,
  CopyHistoryEntryDto,
  CreateFineEventRequest,
  CreateReplacementRequest,
  DecideWaiverRequest,
  FineEventDto,
  FineRulesDto,
  FineRulesResponse,
  ReplacementDto,
  ReplacementListResponse,
  ResolveConditionAlertRequest,
  StocktakeDto,
  StocktakeItemDto,
  StocktakeSummaryDto,
  WaiverRequestDto,
  WeedingCandidateDto,
  RegisterRequest,
  LoginRequest,
  AuthResponse,
  CreateOrganizationRequest,
  CreateLibraryRequest,
  InviteMemberRequest,
  AcceptInviteRequest,
  OrganizationDetailsResponse,
  LibraryDto,
  CatalogSearchResponse,
  BookWorkDto,
  AlsoBorrowedBookDto,
  BookCopyDto,
  InventoryStatsResponse,
  FloorPlanResponse,
  FloorCirculationHeatmapResponse,
  RackDetailResponse,
  LibraryFloorDto,
  CreateFloorRequest,
  UpdateFloorRequest,
  FloorPlanVersionDto,
  SaveFloorPlanDraftRequest,
  ValidateFloorPlanResponse,
  PublishFloorPlanResponse,
  LogicalRackDto,
  CirculationPolicyDto,
  LoanDto,
  ReservationDto,
  CheckoutRequest,
  CheckoutResponse,
  ReturnRequest,
  ReturnResponse,
  CreateReservationRequest,
  ReadyForPickupRequest,
  CirculationDeskStatsResponse,
  WalletDto,
  WalletTransactionDto,
  TopUpRequest,
  FineDto,
  PayFineRequest,
  WaiveFineRequest,
  CreateManualFineRequest,
  GenerateOverdueFinesResponse,
  NotificationDto,
  NotificationPreferencesDto,
  SystemAuditLogDto,
  JobRunResultDto,
  ReviewDto,
  CreateReviewRequest,
  ReviewCommentDto,
  CreateReviewCommentRequest,
  ModerateReviewRequest,
  ReviewPolicyConfigDto,
  ReviewEligibilityDto,
  CollectionDto,
  CreateCollectionRequest,
  UpdateCollectionRequest,
  BadgeDto,
  ReaderBadgeDto,
  AwardBadgeRequest,
  SharedCollectionResponse,
  SharedReviewResponse,
  LibraryDirectoryEntryDto,
  ReaderAccessRequestDto,
  CreateAccessRequestRequest,
  ReviewAccessRequestRequest,
  UserLibraryMembershipDto,
  OrganizationMemberDto,
  UpdateMemberAccessRequest,
  LibraryCardDto,
  OpeningHoursDto,
  ReadingYearDto,
  WishlistItemDto,
  UpdateOpeningHoursRequest,
  UpdateOpeningHoursResponse,
  LibraryCardLookupDto,
  BookLookupResult,
  CatalogImportRequest,
  CatalogImportResponse,
  CoverRefreshResponse,
  DeskTodayDto,
  CustomRoleDto,
  SaveRoleRequest,
  FeedbackDto,
  FoundItemDto,
  SaveFoundItemRequest,
  SendFeedbackRequest,
  StaffFeedbackDto,
  StaffFoundItemDto,
  LibraryBrandingDto,
  MemberPlanDto,
  MembershipPlanDto,
  MyPlanDto,
  SavePlanRequest,
  FirstSignInInfo,
  MemberImportRequest,
  MemberImportResponse,
  WaitingMemberDto,
  NoticeDto,
  SaveNoticeRequest,
  QuickFindResponse,
  ReaderTimelineDto,
  ShelfOptionDto,
  UpdateCopiesRequest,
  UpdateCopiesResponse,
  WaiveFinesRequest,
  WaiveFinesResponse,
  ErrorEventSummaryDto,
  ErrorEventDetailDto,
} from '@library/contracts';

import { ApiError, MESSAGES, resilientFetch } from './network';

const API_BASE = '/api/v1';
export { ApiError } from './network';

/**
 * The session lives only in the API's HttpOnly `auth_token` cookie, which page
 * scripts can't read. Every request sends `X-Requested-With`, which the API
 * requires on cookie-authenticated writes as CSRF protection.
 */
export const API_REQUEST_HEADERS: Record<string, string> = { 'X-Requested-With': 'libo-web' };

// Older builds kept the JWT in localStorage; remove any leftover copy.
localStorage.removeItem('auth_token');

/**
 * The AbortSignal for the API call being started right now (see withSignal). Read
 * synchronously at the start of request(), before anything awaits.
 */
let pendingSignal: AbortSignal | undefined;

/**
 * Runs one `api.*` call with an AbortSignal, so a query that is no longer needed
 * (the user moved on, or typed more) cancels its request:
 * `queryFn: ({ signal }) => withSignal(signal, () => api.inventory.getInventory(...))`
 */
export function withSignal<T>(signal: AbortSignal | undefined, call: () => Promise<T>): Promise<T> {
  pendingSignal = signal;
  try {
    return call();
  } finally {
    pendingSignal = undefined;
  }
}

/** Calls that do slow work on the server (Open Library lookups, imports, reports) get longer than the usual 15 s. */
const SLOW_CALL_TIMEOUT_MS = 120_000;

/** Sent when the API stops accepting this session: signed out elsewhere, or two-step sign-in is now needed. */
export const SESSION_CHANGED_EVENT = 'libo:session-changed';

export async function request<T>(endpoint: string, options: RequestInit = {}, timing: { timeoutMs?: number } = {}): Promise<T> {
  const signal = options.signal ?? pendingSignal;
  pendingSignal = undefined;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...API_REQUEST_HEADERS,
    ...(options.headers as Record<string, string>),
  };

  const response = await resilientFetch(
    `${API_BASE}${endpoint}`,
    {
      ...options,
      signal,
      headers,
      credentials: 'include',
    },
    timing.timeoutMs ? { timeoutMs: timing.timeoutMs } : undefined,
  );

  const contentType = response.headers.get('content-type');
  const isJson = contentType && contentType.includes('application/json');
  const data = isJson ? await response.json().catch(() => null) : null;

  if (!response.ok) {
    const message = Array.isArray(data?.message) ? data.message.join(', ') : data?.message;
    // A proxy's HTML error page (or no body) means the API itself didn't answer.
    const fallback =
      response.status >= 500 ? MESSAGES.serverDown(response.status) : `Request failed with status ${response.status}`;
    // Not for the call that checks the session: that would go round in circles.
    if ((response.status === 401 || data?.code === 'TWO_FACTOR_REQUIRED') && endpoint !== '/auth/me') {
      window.dispatchEvent(new Event(SESSION_CHANGED_EVENT));
    }
    throw new ApiError(message || fallback, 'http', response.status);
  }

  return data as T;
}

/** Fetches a file and hands it to the browser to save. Returns the name it was saved under. */
export async function downloadFile(endpoint: string, fallbackName: string): Promise<string> {
  const response = await resilientFetch(
    `${API_BASE}${endpoint}`,
    { headers: API_REQUEST_HEADERS, credentials: 'include' },
    { timeoutMs: SLOW_CALL_TIMEOUT_MS },
  );
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    const message = Array.isArray(data?.message) ? data.message.join(', ') : data?.message;
    const fallback =
      response.status >= 500
        ? MESSAGES.serverDown(response.status)
        : `The file couldn't be downloaded (${response.status}).`;
    throw new ApiError(message || fallback, 'http', response.status);
  }
  const filename = response.headers.get('content-disposition')?.match(/filename="([^"]+)"/)?.[1] ?? fallbackName;
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return filename;
}

export const api = {
  auth: {
    register: async (body: RegisterRequest): Promise<AuthResponse> => {
      const res = await request<AuthResponse>('/auth/register', {
        method: 'POST',
        body: JSON.stringify(body),
      });
      return res;
    },
    login: async (body: LoginRequest): Promise<LoginResponse> => {
      const res = await request<LoginResponse>('/auth/login', {
        method: 'POST',
        body: JSON.stringify(body),
      });
      return res;
    },
    logout: async (): Promise<{ success: boolean }> => {
      await request<{ success: boolean }>('/auth/logout', { method: 'POST' });
      return { success: true };
    },
    getMe: async (): Promise<AuthResponse> => {
      return request<AuthResponse>('/auth/me');
    },
    /** The second step, with the challenge that `login` answered with. */
    loginCode: async (challenge: string, code: string): Promise<AuthResponse> =>
      request<AuthResponse>('/auth/login/code', { method: 'POST', body: JSON.stringify({ challenge, code }) }),
    changePassword: async (password: string, newPassword: string, code?: string): Promise<void> =>
      request<void>('/auth/password/change', { method: 'POST', body: JSON.stringify({ password, newPassword, code }) }),
    forgotPassword: async (email: string): Promise<ForgotPasswordResponse> =>
      request<ForgotPasswordResponse>('/auth/password/forgot', { method: 'POST', body: JSON.stringify({ email }) }),
    /** With the token from the emailed link. Signs nobody in. */
    resetPassword: async (token: string, password: string): Promise<void> =>
      request<void>('/auth/password/reset', { method: 'POST', body: JSON.stringify({ token, password }) }),
    security: async (): Promise<SecurityDto> => request<SecurityDto>('/auth/security'),
    endSession: async (sessionId: string): Promise<void> => request<void>(`/auth/sessions/${sessionId}`, { method: 'DELETE' }),
    endOtherSessions: async (): Promise<{ signedOut: number }> =>
      request<{ signedOut: number }>('/auth/sessions/end-others', { method: 'POST' }),
    setUpTwoFactor: async (password: string): Promise<TwoFactorSetupDto> =>
      request<TwoFactorSetupDto>('/auth/two-factor/setup', { method: 'POST', body: JSON.stringify({ password }) }),
    enableTwoFactor: async (code: string): Promise<RecoveryCodesDto> =>
      request<RecoveryCodesDto>('/auth/two-factor/enable', { method: 'POST', body: JSON.stringify({ code }) }),
    renewRecoveryCodes: async (code: string): Promise<RecoveryCodesDto> =>
      request<RecoveryCodesDto>('/auth/two-factor/recovery-codes', { method: 'POST', body: JSON.stringify({ code }) }),
    disableTwoFactor: async (password: string, code: string): Promise<void> =>
      request<void>('/auth/two-factor/disable', { method: 'POST', body: JSON.stringify({ password, code }) }),
  },
  account: {
    download: async (format: 'json' | 'csv'): Promise<string> =>
      downloadFile(`/account/export?format=${format}`, `my-library-data.${format}`),
    deletionCheck: async (): Promise<AccountDeletionDto> => request<AccountDeletionDto>('/account/deletion'),
    delete: async (password: string, code?: string): Promise<void> =>
      request<void>('/account/delete', { method: 'POST', body: JSON.stringify({ password, code }) }, { timeoutMs: SLOW_CALL_TIMEOUT_MS }),
  },
  errors: {
    list: async (orgId: string, status: 'open' | 'resolved' | 'all' = 'open'): Promise<{ items: ErrorEventSummaryDto[] }> => {
      return request(`/organizations/${orgId}/errors?status=${status}`);
    },
    get: async (orgId: string, errorId: string): Promise<ErrorEventDetailDto> => {
      return request(`/organizations/${orgId}/errors/${errorId}`);
    },
    resolve: async (orgId: string, errorId: string): Promise<ErrorEventDetailDto> => {
      return request(`/organizations/${orgId}/errors/${errorId}/resolve`, { method: 'POST' });
    },
    /** Makes the API fail on purpose (answers 500), to check that monitoring works. */
    sendTestError: async (orgId: string): Promise<void> => {
      await request(`/organizations/${orgId}/errors/test`, { method: 'POST' }).catch(() => undefined);
    },
  },
  organizations: {
    getAll: async (): Promise<OrganizationDetailsResponse[]> => {
      return request<OrganizationDetailsResponse[]>('/organizations');
    },
    getById: async (orgId: string): Promise<OrganizationDetailsResponse> => {
      return request<OrganizationDetailsResponse>(`/organizations/${orgId}`);
    },
    create: async (body: CreateOrganizationRequest): Promise<OrganizationDetailsResponse> => {
      return request<OrganizationDetailsResponse>('/organizations', {
        method: 'POST',
        body: JSON.stringify(body),
      });
    },
    createLibrary: async (orgId: string, body: CreateLibraryRequest): Promise<LibraryDto> => {
      return request<LibraryDto>(`/organizations/${orgId}/libraries`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
    },
    inviteMember: async (
      orgId: string,
      body: InviteMemberRequest,
    ): Promise<{ invitationId: string; email: string; proposedRole: string; token: string; expiresAt: string }> => {
      return request(`/organizations/${orgId}/invitations`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
    },
    getMembers: async (orgId: string): Promise<OrganizationMemberDto[]> => {
      return request<OrganizationMemberDto[]>(`/organizations/${orgId}/members`);
    },
    updateMemberAccess: async (
      orgId: string,
      targetUserId: string,
      body: UpdateMemberAccessRequest,
    ): Promise<{ success: boolean; userId: string; role: string; status: string }> => {
      return request(`/organizations/${orgId}/members/${targetUserId}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      });
    },
    getInvitations: async (
      orgId: string,
    ): Promise<Array<{
      invitationId: string;
      email: string;
      proposedRole: string;
      targetLibraryId?: string | null;
      expiresAt: string;
      acceptedAt?: string | null;
      createdAt: string;
    }>> => {
      return request(`/organizations/${orgId}/invitations`);
    },
    acceptInvite: async (body: AcceptInviteRequest): Promise<{ success: boolean; organizationId: string; role: string }> => {
      return request('/organizations/invitations/accept', {
        method: 'POST',
        body: JSON.stringify(body),
      });
    },
  },
  catalog: {
    search: async (
      orgId: string,
      libraryId: string,
      params?: { search?: string; category?: string; author?: string; status?: string; sort?: string; addedWithinDays?: number; limit?: number; offset?: number },
    ): Promise<CatalogSearchResponse> => {
      const q = new URLSearchParams();
      if (params?.search) q.set('search', params.search);
      if (params?.category) q.set('category', params.category);
      if (params?.author) q.set('author', params.author);
      if (params?.status) q.set('status', params.status);
      if (params?.sort) q.set('sort', params.sort);
      if (params?.addedWithinDays) q.set('addedWithinDays', String(params.addedWithinDays));
      if (params?.limit) q.set('limit', String(params.limit));
      if (params?.offset) q.set('offset', String(params.offset));
      const qs = q.toString() ? `?${q.toString()}` : '';
      return request<CatalogSearchResponse>(`/organizations/${orgId}/libraries/${libraryId}/catalog${qs}`);
    },
    getBookDetails: async (
      orgId: string,
      libraryId: string,
      bookId: string,
    ): Promise<BookWorkDto> => {
      return request<BookWorkDto>(`/organizations/${orgId}/libraries/${libraryId}/catalog/${bookId}`);
    },
    getAlsoBorrowed: async (
      orgId: string,
      libraryId: string,
      bookId: string,
    ): Promise<{ items: AlsoBorrowedBookDto[] }> => {
      return request(`/organizations/${orgId}/libraries/${libraryId}/catalog/${bookId}/also-borrowed`);
    },
    seedDemo: async (
      orgId: string,
      libraryId: string,
    ): Promise<{ success: boolean; message: string }> => {
      return request(`/organizations/${orgId}/libraries/${libraryId}/catalog/seed`, {
        method: 'POST',
      });
    },
    /** Book details from Open Library for up to 50 ISBNs (staff only). */
    lookupIsbns: async (orgId: string, libraryId: string, isbns: string[]): Promise<BookLookupResult[]> => {
      return request(
        `/organizations/${orgId}/libraries/${libraryId}/catalog/lookup`,
        { method: 'POST', body: JSON.stringify({ isbns }) },
        { timeoutMs: SLOW_CALL_TIMEOUT_MS },
      );
    },
    importBooks: async (orgId: string, libraryId: string, body: CatalogImportRequest): Promise<CatalogImportResponse> => {
      return request(
        `/organizations/${orgId}/libraries/${libraryId}/catalog/import`,
        { method: 'POST', body: JSON.stringify(body) },
        { timeoutMs: SLOW_CALL_TIMEOUT_MS },
      );
    },
    refreshCovers: async (orgId: string, libraryId: string): Promise<CoverRefreshResponse> => {
      return request(
        `/organizations/${orgId}/libraries/${libraryId}/catalog/covers/refresh`,
        { method: 'POST' },
        { timeoutMs: SLOW_CALL_TIMEOUT_MS },
      );
    },
  },
  reports: {
    /** Downloads a CSV report and saves it with the name the API gives it. */
    download: async (
      orgId: string,
      libraryId: string,
      kind: ReportKind,
      range: { from?: string; to?: string } = {},
    ): Promise<string> => {
      const q = new URLSearchParams();
      if (range.from) q.set('from', range.from);
      if (range.to) q.set('to', range.to);
      const qs = q.toString() ? `?${q}` : '';
      return downloadFile(`/organizations/${orgId}/libraries/${libraryId}/reports/${kind}.csv${qs}`, `${kind}.csv`);
    },
  },
  desk: {
    today: async (orgId: string, libraryId: string): Promise<DeskTodayDto> =>
      request<DeskTodayDto>(`/organizations/${orgId}/libraries/${libraryId}/desk/today`),
    timeline: async (orgId: string, libraryId: string, readerId: string, offset = 0): Promise<ReaderTimelineDto> =>
      request<ReaderTimelineDto>(`/organizations/${orgId}/libraries/${libraryId}/readers/${readerId}/timeline?offset=${offset}`),
    addNote: async (orgId: string, libraryId: string, readerId: string, body: string): Promise<{ noteId: string }> =>
      request<{ noteId: string }>(`/organizations/${orgId}/libraries/${libraryId}/readers/${readerId}/notes`, {
        method: 'POST',
        body: JSON.stringify({ body }),
      }),
    deleteNote: async (orgId: string, libraryId: string, noteId: string): Promise<void> =>
      request<void>(`/organizations/${orgId}/libraries/${libraryId}/reader-notes/${noteId}`, { method: 'DELETE' }),
  },
  notices: {
    current: async (orgId: string, libraryId: string): Promise<NoticeDto[]> =>
      request<NoticeDto[]>(`/organizations/${orgId}/libraries/${libraryId}/notices`),
    all: async (orgId: string, libraryId: string): Promise<NoticeDto[]> =>
      request<NoticeDto[]>(`/organizations/${orgId}/libraries/${libraryId}/notices/all`),
    create: async (orgId: string, libraryId: string, body: SaveNoticeRequest): Promise<NoticeDto> =>
      request<NoticeDto>(`/organizations/${orgId}/libraries/${libraryId}/notices`, {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    update: async (orgId: string, libraryId: string, id: string, body: SaveNoticeRequest): Promise<NoticeDto> =>
      request<NoticeDto>(`/organizations/${orgId}/libraries/${libraryId}/notices/${id}`, {
        method: 'PUT',
        body: JSON.stringify(body),
      }),
    remove: async (orgId: string, libraryId: string, id: string): Promise<void> =>
      request<void>(`/organizations/${orgId}/libraries/${libraryId}/notices/${id}`, { method: 'DELETE' }),
  },
  members: {
    import: async (orgId: string, libraryId: string, body: MemberImportRequest): Promise<MemberImportResponse> =>
      request<MemberImportResponse>(
        `/organizations/${orgId}/libraries/${libraryId}/members/import`,
        { method: 'POST', body: JSON.stringify(body) },
        { timeoutMs: SLOW_CALL_TIMEOUT_MS },
      ),
    waiting: async (orgId: string, libraryId: string): Promise<WaitingMemberDto[]> =>
      request<WaitingMemberDto[]>(`/organizations/${orgId}/libraries/${libraryId}/members/waiting`),
    renewLink: async (orgId: string, libraryId: string, userId: string): Promise<{ token: string }> =>
      request<{ token: string }>(`/organizations/${orgId}/libraries/${libraryId}/members/${userId}/first-link`, { method: 'POST' }),
    checkFirstLink: async (token: string): Promise<FirstSignInInfo> =>
      request<FirstSignInInfo>(`/first-sign-in/check`, { method: 'POST', body: JSON.stringify({ token }) }),
    firstSignIn: async (token: string, password: string): Promise<{ email: string }> =>
      request<{ email: string }>(`/first-sign-in`, { method: 'POST', body: JSON.stringify({ token, password }) }),
  },
  plans: {
    list: async (orgId: string, libraryId: string): Promise<MembershipPlanDto[]> =>
      request<MembershipPlanDto[]>(`/organizations/${orgId}/libraries/${libraryId}/plans`),
    create: async (orgId: string, libraryId: string, body: SavePlanRequest): Promise<{ planId: string }> =>
      request<{ planId: string }>(`/organizations/${orgId}/libraries/${libraryId}/plans`, {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    update: async (orgId: string, libraryId: string, planId: string, body: SavePlanRequest): Promise<{ planId: string }> =>
      request<{ planId: string }>(`/organizations/${orgId}/libraries/${libraryId}/plans/${planId}`, {
        method: 'PUT',
        body: JSON.stringify(body),
      }),
    setOpen: async (orgId: string, libraryId: string, planId: string, open: boolean): Promise<void> =>
      request<void>(`/organizations/${orgId}/libraries/${libraryId}/plans/${planId}/open`, {
        method: 'POST',
        body: JSON.stringify({ open }),
      }),
    mine: async (orgId: string, libraryId: string): Promise<MyPlanDto> =>
      request<MyPlanDto>(`/organizations/${orgId}/libraries/${libraryId}/my-plan`),
    choose: async (orgId: string, libraryId: string, planId: string): Promise<MemberPlanDto> =>
      request<MemberPlanDto>(`/organizations/${orgId}/libraries/${libraryId}/my-plan/${planId}`, { method: 'POST' }),
    assign: async (orgId: string, libraryId: string, userId: string, planId: string | null): Promise<{ plan: MemberPlanDto | null }> =>
      request<{ plan: MemberPlanDto | null }>(`/organizations/${orgId}/libraries/${libraryId}/members/${userId}/plan`, {
        method: 'PUT',
        body: JSON.stringify({ planId }),
      }),
  },
  branding: {
    get: async (orgId: string, libraryId: string): Promise<LibraryBrandingDto> =>
      request<LibraryBrandingDto>(`/organizations/${orgId}/libraries/${libraryId}/branding`),
    save: async (orgId: string, libraryId: string, body: LibraryBrandingDto): Promise<LibraryBrandingDto> =>
      request<LibraryBrandingDto>(`/organizations/${orgId}/libraries/${libraryId}/branding`, {
        method: 'PUT',
        body: JSON.stringify(body),
      }),
  },
  foundItems: {
    list: async (orgId: string, libraryId: string): Promise<FoundItemDto[]> =>
      request<FoundItemDto[]>(`/organizations/${orgId}/libraries/${libraryId}/found-items`),
    all: async (orgId: string, libraryId: string): Promise<StaffFoundItemDto[]> =>
      request<StaffFoundItemDto[]>(`/organizations/${orgId}/libraries/${libraryId}/found-items/all`),
    add: async (orgId: string, libraryId: string, body: SaveFoundItemRequest): Promise<{ itemId: string }> =>
      request<{ itemId: string }>(`/organizations/${orgId}/libraries/${libraryId}/found-items`, {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    update: async (orgId: string, libraryId: string, itemId: string, body: SaveFoundItemRequest): Promise<{ itemId: string }> =>
      request<{ itemId: string }>(`/organizations/${orgId}/libraries/${libraryId}/found-items/${itemId}`, {
        method: 'PUT',
        body: JSON.stringify(body),
      }),
    claim: async (orgId: string, libraryId: string, itemId: string, message: string): Promise<void> =>
      request<void>(`/organizations/${orgId}/libraries/${libraryId}/found-items/${itemId}/claim`, {
        method: 'POST',
        body: JSON.stringify({ message }),
      }),
    withdraw: async (orgId: string, libraryId: string, itemId: string): Promise<void> =>
      request<void>(`/organizations/${orgId}/libraries/${libraryId}/found-items/${itemId}/claim`, { method: 'DELETE' }),
    decline: async (orgId: string, libraryId: string, itemId: string, userId: string): Promise<void> =>
      request<void>(`/organizations/${orgId}/libraries/${libraryId}/found-items/${itemId}/claims/${userId}/decline`, { method: 'POST' }),
    markReturned: async (orgId: string, libraryId: string, itemId: string, claimantUserId: string | null): Promise<void> =>
      request<void>(`/organizations/${orgId}/libraries/${libraryId}/found-items/${itemId}/return`, {
        method: 'POST',
        body: JSON.stringify({ claimantUserId }),
      }),
    dispose: async (orgId: string, libraryId: string, itemId: string): Promise<void> =>
      request<void>(`/organizations/${orgId}/libraries/${libraryId}/found-items/${itemId}/dispose`, { method: 'POST' }),
  },
  feedback: {
    send: async (orgId: string, libraryId: string, body: SendFeedbackRequest): Promise<void> =>
      request<void>(`/organizations/${orgId}/libraries/${libraryId}/feedback`, { method: 'POST', body: JSON.stringify(body) }),
    mine: async (orgId: string, libraryId: string): Promise<FeedbackDto[]> =>
      request<FeedbackDto[]>(`/organizations/${orgId}/libraries/${libraryId}/feedback/mine`),
    list: async (orgId: string, libraryId: string): Promise<StaffFeedbackDto[]> =>
      request<StaffFeedbackDto[]>(`/organizations/${orgId}/libraries/${libraryId}/feedback`),
    reply: async (orgId: string, libraryId: string, id: string, reply: string): Promise<void> =>
      request<void>(`/organizations/${orgId}/libraries/${libraryId}/feedback/${id}/reply`, {
        method: 'POST',
        body: JSON.stringify({ reply }),
      }),
    setDone: async (orgId: string, libraryId: string, id: string, done: boolean): Promise<void> =>
      request<void>(`/organizations/${orgId}/libraries/${libraryId}/feedback/${id}/done`, {
        method: 'POST',
        body: JSON.stringify({ done }),
      }),
  },
  roles: {
    list: async (orgId: string, libraryId: string): Promise<CustomRoleDto[]> =>
      request<CustomRoleDto[]>(`/organizations/${orgId}/libraries/${libraryId}/roles`),
    create: async (orgId: string, libraryId: string, body: SaveRoleRequest): Promise<{ roleId: string }> =>
      request<{ roleId: string }>(`/organizations/${orgId}/libraries/${libraryId}/roles`, {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    update: async (orgId: string, libraryId: string, roleId: string, body: SaveRoleRequest): Promise<{ roleId: string }> =>
      request<{ roleId: string }>(`/organizations/${orgId}/libraries/${libraryId}/roles/${roleId}`, {
        method: 'PUT',
        body: JSON.stringify(body),
      }),
    remove: async (orgId: string, libraryId: string, roleId: string): Promise<void> =>
      request<void>(`/organizations/${orgId}/libraries/${libraryId}/roles/${roleId}`, { method: 'DELETE' }),
    assign: async (orgId: string, libraryId: string, userId: string, roleId: string | null): Promise<void> =>
      request<void>(`/organizations/${orgId}/libraries/${libraryId}/members/${userId}/role`, {
        method: 'PUT',
        body: JSON.stringify({ roleId }),
      }),
  },
  quickFind: async (orgId: string, libraryId: string, q: string): Promise<QuickFindResponse> =>
    request<QuickFindResponse>(`/organizations/${orgId}/libraries/${libraryId}/quick-find?q=${encodeURIComponent(q)}`),
  suggestions: {
    list: async (orgId: string, libraryId: string, show: 'open' | 'closed'): Promise<PurchaseSuggestionDto[]> =>
      request<PurchaseSuggestionDto[]>(`/organizations/${orgId}/libraries/${libraryId}/suggestions?show=${show}`),
    create: async (orgId: string, libraryId: string, body: CreateSuggestionRequest): Promise<CreateSuggestionResponse> =>
      request<CreateSuggestionResponse>(`/organizations/${orgId}/libraries/${libraryId}/suggestions`, {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    vote: async (orgId: string, libraryId: string, id: string): Promise<PurchaseSuggestionDto> =>
      request<PurchaseSuggestionDto>(`/organizations/${orgId}/libraries/${libraryId}/suggestions/${id}/vote`, {
        method: 'POST',
      }),
    unvote: async (orgId: string, libraryId: string, id: string): Promise<void> =>
      request<void>(`/organizations/${orgId}/libraries/${libraryId}/suggestions/${id}/vote`, {
        method: 'DELETE',
      }),
    decide: async (orgId: string, libraryId: string, id: string, body: DecideSuggestionRequest): Promise<PurchaseSuggestionDto> =>
      request<PurchaseSuggestionDto>(`/organizations/${orgId}/libraries/${libraryId}/suggestions/${id}/decide`, {
        method: 'POST',
        body: JSON.stringify(body),
      }),
  },
  transfers: {
    list: async (orgId: string, libraryId: string, show: 'open' | 'closed'): Promise<TransfersResponse> =>
      request<TransfersResponse>(`/organizations/${orgId}/libraries/${libraryId}/transfers?show=${show}`),
    availability: async (
      orgId: string,
      libraryId: string,
      of: { bookId: string } | { editionId: string },
    ): Promise<BranchAvailabilityDto[]> =>
      request<BranchAvailabilityDto[]>(
        `/organizations/${orgId}/libraries/${libraryId}/transfers/availability?${new URLSearchParams(of)}`,
      ),
    request: async (orgId: string, libraryId: string, body: RequestTransferRequest): Promise<TransferDto> =>
      request<TransferDto>(`/organizations/${orgId}/libraries/${libraryId}/transfers`, {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    sendCopy: async (orgId: string, libraryId: string, body: SendCopyRequest): Promise<TransferDto> =>
      request<TransferDto>(`/organizations/${orgId}/libraries/${libraryId}/transfers/send`, {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    send: async (orgId: string, libraryId: string, id: string, barcode: string): Promise<TransferDto> =>
      request<TransferDto>(`/organizations/${orgId}/libraries/${libraryId}/transfers/${id}/send`, {
        method: 'POST',
        body: JSON.stringify({ barcode }),
      }),
    receive: async (orgId: string, libraryId: string, id: string, body: ReceiveTransferRequest): Promise<ReceiveTransferResponse> =>
      request<ReceiveTransferResponse>(`/organizations/${orgId}/libraries/${libraryId}/transfers/${id}/receive`, {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    cancel: async (orgId: string, libraryId: string, id: string, reason: string): Promise<TransferDto> =>
      request<TransferDto>(`/organizations/${orgId}/libraries/${libraryId}/transfers/${id}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason }),
      }),
  },
  kiosk: {
    list: async (orgId: string, libraryId: string): Promise<KioskDto[]> =>
      request<KioskDto[]>(`/organizations/${orgId}/libraries/${libraryId}/kiosks`),
    /** Swaps this device's session for a kiosk one: every other call answers 401 afterwards. */
    start: async (orgId: string, libraryId: string, pin: string): Promise<void> =>
      request<void>(`/organizations/${orgId}/libraries/${libraryId}/kiosks`, {
        method: 'POST',
        body: JSON.stringify({ pin }),
      }),
    end: async (orgId: string, libraryId: string, id: string): Promise<void> =>
      request<void>(`/organizations/${orgId}/libraries/${libraryId}/kiosks/${id}`, {
        method: 'DELETE',
      }),
    // From here on, for a device in kiosk mode only
    session: async (): Promise<KioskSessionDto> => request<KioskSessionDto>(`/kiosk`),
    reader: async (cardNumber: string): Promise<KioskReaderDto> =>
      request<KioskReaderDto>(`/kiosk/card`, { method: 'POST', body: JSON.stringify({ cardNumber }) }),
    checkout: async (cardNumber: string, barcode: string): Promise<KioskCheckoutDto> =>
      request<KioskCheckoutDto>(`/kiosk/checkout`, { method: 'POST', body: JSON.stringify({ cardNumber, barcode }) }),
    exit: async (pin: string): Promise<void> => request<void>(`/kiosk/exit`, { method: 'POST', body: JSON.stringify({ pin }) }),
  },
  copyCare: {
    getReplacements: async (orgId: string, libraryId: string, show: 'open' | 'closed'): Promise<ReplacementListResponse> =>
      request<ReplacementListResponse>(`/organizations/${orgId}/libraries/${libraryId}/replacements?show=${show}`),
    requestReplacement: async (orgId: string, libraryId: string, body: CreateReplacementRequest): Promise<ReplacementDto> =>
      request<ReplacementDto>(`/organizations/${orgId}/libraries/${libraryId}/replacements`, {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    approveReplacement: async (orgId: string, libraryId: string, id: string): Promise<ReplacementDto> =>
      request<ReplacementDto>(`/organizations/${orgId}/libraries/${libraryId}/replacements/${id}/approve`, {
        method: 'POST',
      }),
    orderReplacement: async (orgId: string, libraryId: string, id: string): Promise<ReplacementDto> =>
      request<ReplacementDto>(`/organizations/${orgId}/libraries/${libraryId}/replacements/${id}/order`, {
        method: 'POST',
      }),
    receiveReplacement: async (orgId: string, libraryId: string, id: string, barcode: string): Promise<ReplacementDto> =>
      request<ReplacementDto>(`/organizations/${orgId}/libraries/${libraryId}/replacements/${id}/receive`, {
        method: 'POST',
        body: JSON.stringify({ barcode }),
      }),
    cancelReplacement: async (orgId: string, libraryId: string, id: string, reason: string): Promise<ReplacementDto> =>
      request<ReplacementDto>(`/organizations/${orgId}/libraries/${libraryId}/replacements/${id}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason }),
      }),
    getHistory: async (orgId: string, libraryId: string, copyId: string): Promise<CopyHistoryEntryDto[]> =>
      request<CopyHistoryEntryDto[]>(`/organizations/${orgId}/libraries/${libraryId}/copies/${copyId}/history`),
    addPhoto: async (orgId: string, libraryId: string, copyId: string, entryId: string, photo: Blob): Promise<void> =>
      request<void>(`/organizations/${orgId}/libraries/${libraryId}/copies/${copyId}/history/${entryId}/photo`, {
        method: 'PUT',
        body: photo,
        headers: { 'Content-Type': photo.type },
      }),
    photoUrl: (orgId: string, libraryId: string, copyId: string, entryId: string) =>
      `${API_BASE}/organizations/${orgId}/libraries/${libraryId}/copies/${copyId}/history/${entryId}/photo`,
    getAlerts: async (orgId: string, libraryId: string): Promise<ConditionAlertDto[]> =>
      request<ConditionAlertDto[]>(`/organizations/${orgId}/libraries/${libraryId}/condition-alerts`),
    resolveAlert: async (orgId: string, libraryId: string, copyId: string, body: ResolveConditionAlertRequest): Promise<{ resolved: boolean }> =>
      request<{ resolved: boolean }>(`/organizations/${orgId}/libraries/${libraryId}/condition-alerts/${copyId}`, {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    getWeeding: async (orgId: string, libraryId: string, years: number): Promise<WeedingCandidateDto[]> =>
      request<WeedingCandidateDto[]>(`/organizations/${orgId}/libraries/${libraryId}/weeding?years=${years}`),
    getStocktakes: async (orgId: string, libraryId: string): Promise<StocktakeSummaryDto[]> =>
      request<StocktakeSummaryDto[]>(`/organizations/${orgId}/libraries/${libraryId}/stocktakes`),
    startStocktake: async (orgId: string, libraryId: string, shelfId?: string): Promise<StocktakeDto> =>
      request<StocktakeDto>(`/organizations/${orgId}/libraries/${libraryId}/stocktakes`, {
        method: 'POST',
        body: JSON.stringify({ shelfId }),
      }),
    getStocktake: async (orgId: string, libraryId: string, id: string): Promise<StocktakeDto> =>
      request<StocktakeDto>(`/organizations/${orgId}/libraries/${libraryId}/stocktakes/${id}`),
    scanCopy: async (orgId: string, libraryId: string, id: string, body: { barcode: string; shelfId?: string }): Promise<StocktakeItemDto> =>
      request<StocktakeItemDto>(`/organizations/${orgId}/libraries/${libraryId}/stocktakes/${id}/scans`, {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    completeStocktake: async (orgId: string, libraryId: string, id: string, body: CompleteStocktakeRequest): Promise<StocktakeDto> =>
      request<StocktakeDto>(`/organizations/${orgId}/libraries/${libraryId}/stocktakes/${id}/complete`, {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    cancelStocktake: async (orgId: string, libraryId: string, id: string): Promise<{ cancelled: boolean }> =>
      request<{ cancelled: boolean }>(`/organizations/${orgId}/libraries/${libraryId}/stocktakes/${id}/cancel`, {
        method: 'POST',
      }),
  },
  inventory: {
    getShelves: async (orgId: string, libraryId: string): Promise<ShelfOptionDto[]> =>
      request<ShelfOptionDto[]>(`/organizations/${orgId}/libraries/${libraryId}/locations/shelves`),
    updateCopies: async (orgId: string, libraryId: string, body: UpdateCopiesRequest): Promise<UpdateCopiesResponse> =>
      request<UpdateCopiesResponse>(`/organizations/${orgId}/libraries/${libraryId}/inventory/batch`, {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    getInventory: async (
      orgId: string,
      libraryId: string,
      params?: { search?: string; status?: string; condition?: string; limit?: number; offset?: number },
    ): Promise<{ items: BookCopyDto[]; stats: InventoryStatsResponse; total: number }> => {
      const q = new URLSearchParams();
      if (params?.search) q.set('search', params.search);
      if (params?.status) q.set('status', params.status);
      if (params?.condition) q.set('condition', params.condition);
      if (params?.limit) q.set('limit', String(params.limit));
      if (params?.offset) q.set('offset', String(params.offset));
      const qs = q.toString() ? `?${q.toString()}` : '';
      return request(`/organizations/${orgId}/libraries/${libraryId}/inventory${qs}`);
    },
    createCopy: async (
      orgId: string,
      libraryId: string,
      body: { editionId: string; barcode: string; condition?: string; status?: string; homeLocationId: string },
    ): Promise<BookCopyDto> => {
      return request<BookCopyDto>(`/organizations/${orgId}/libraries/${libraryId}/inventory`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
    },
  },
  floorPlan: {
    getFloors: async (orgId: string, libraryId: string): Promise<LibraryFloorDto[]> => {
      return request<LibraryFloorDto[]>(`/organizations/${orgId}/libraries/${libraryId}/floors`);
    },
    createFloor: async (
      orgId: string,
      libraryId: string,
      body: CreateFloorRequest,
    ): Promise<LibraryFloorDto> => {
      return request<LibraryFloorDto>(`/organizations/${orgId}/libraries/${libraryId}/floors`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
    },
    getFloor: async (
      orgId: string,
      libraryId: string,
      floorId: string,
    ): Promise<LibraryFloorDto> => {
      return request<LibraryFloorDto>(`/organizations/${orgId}/libraries/${libraryId}/floors/${floorId}`);
    },
    updateFloor: async (
      orgId: string,
      libraryId: string,
      floorId: string,
      body: UpdateFloorRequest,
    ): Promise<LibraryFloorDto> => {
      return request<LibraryFloorDto>(`/organizations/${orgId}/libraries/${libraryId}/floors/${floorId}`, {
        method: 'PUT',
        body: JSON.stringify(body),
      });
    },
    deleteFloor: async (
      orgId: string,
      libraryId: string,
      floorId: string,
    ): Promise<void> => {
      return request<void>(`/organizations/${orgId}/libraries/${libraryId}/floors/${floorId}`, {
        method: 'DELETE',
      });
    },
    getLogicalRacks: async (
      orgId: string,
      libraryId: string,
      floorId: string,
    ): Promise<LogicalRackDto[]> => {
      return request<LogicalRackDto[]>(`/organizations/${orgId}/libraries/${libraryId}/floors/${floorId}/racks`);
    },
    getVersions: async (
      orgId: string,
      libraryId: string,
      floorId: string,
    ): Promise<FloorPlanVersionDto[]> => {
      return request<FloorPlanVersionDto[]>(`/organizations/${orgId}/libraries/${libraryId}/floors/${floorId}/versions`);
    },
    getPublishedFloorPlan: async (
      orgId: string,
      libraryId: string,
      floorIdOrNumber: string | number,
    ): Promise<FloorPlanResponse> => {
      if (typeof floorIdOrNumber === 'number') {
        return request<FloorPlanResponse>(`/organizations/${orgId}/libraries/${libraryId}/floors/published-level/${floorIdOrNumber}`);
      }
      return request<FloorPlanResponse>(`/organizations/${orgId}/libraries/${libraryId}/floors/${floorIdOrNumber}/published`);
    },
    getCirculationHeatmap: async (
      orgId: string,
      libraryId: string,
      floorId: string,
      timeRange: '30d' | '90d' | 'all' = '30d',
    ): Promise<FloorCirculationHeatmapResponse> => {
      return request<FloorCirculationHeatmapResponse>(
        `/organizations/${orgId}/libraries/${libraryId}/floors/${floorId}/heatmap?timeRange=${timeRange}`,
      );
    },
    getFloorPlan: async (
      orgId: string,
      libraryId: string,
      floorNumber: number = 1,
    ): Promise<FloorPlanResponse> => {
      return request<FloorPlanResponse>(`/organizations/${orgId}/libraries/${libraryId}/floor-plan?floor=${floorNumber}`);
    },
    getDraft: async (
      orgId: string,
      libraryId: string,
      floorId: string,
    ): Promise<FloorPlanVersionDto> => {
      return request<FloorPlanVersionDto>(`/organizations/${orgId}/libraries/${libraryId}/floors/${floorId}/draft`);
    },
    saveDraft: async (
      orgId: string,
      libraryId: string,
      floorId: string,
      versionId: string,
      body: SaveFloorPlanDraftRequest,
    ): Promise<FloorPlanVersionDto> => {
      return request<FloorPlanVersionDto>(`/organizations/${orgId}/libraries/${libraryId}/floors/${floorId}/draft/${versionId}`, {
        method: 'PUT',
        body: JSON.stringify(body),
      });
    },
    validateDraft: async (
      orgId: string,
      libraryId: string,
      floorId: string,
      versionId: string,
    ): Promise<ValidateFloorPlanResponse> => {
      return request<ValidateFloorPlanResponse>(`/organizations/${orgId}/libraries/${libraryId}/floors/${floorId}/draft/${versionId}/validate`, {
        method: 'POST',
      });
    },
    publishDraft: async (
      orgId: string,
      libraryId: string,
      floorId: string,
      versionId: string,
    ): Promise<PublishFloorPlanResponse> => {
      return request<PublishFloorPlanResponse>(`/organizations/${orgId}/libraries/${libraryId}/floors/${floorId}/draft/${versionId}/publish`, {
        method: 'POST',
      });
    },
    restoreVersion: async (
      orgId: string,
      libraryId: string,
      floorId: string,
      versionId: string,
    ): Promise<FloorPlanVersionDto> => {
      return request<FloorPlanVersionDto>(`/organizations/${orgId}/libraries/${libraryId}/floors/${floorId}/versions/${versionId}/restore`, {
        method: 'POST',
      });
    },
    getRackShelves: async (
      orgId: string,
      libraryId: string,
      rackCode: string,
    ): Promise<RackDetailResponse> => {
      return request<RackDetailResponse>(`/organizations/${orgId}/libraries/${libraryId}/locations/racks/${rackCode}/shelves`);
    },
  },
  circulation: {
    checkout: async (
      orgId: string,
      libraryId: string,
      body: CheckoutRequest,
    ): Promise<CheckoutResponse> => {
      return request<CheckoutResponse>(`/organizations/${orgId}/libraries/${libraryId}/circulation/checkout`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
    },
    returnCopy: async (
      orgId: string,
      libraryId: string,
      body: ReturnRequest,
    ): Promise<ReturnResponse> => {
      return request(`/organizations/${orgId}/libraries/${libraryId}/circulation/return`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
    },
    undoCheckout: async (orgId: string, libraryId: string, loanId: string): Promise<{ undone: boolean }> =>
      request(`/organizations/${orgId}/libraries/${libraryId}/circulation/loans/${loanId}/undo-checkout`, { method: 'POST' }),
    markLoanLost: async (orgId: string, libraryId: string, loanId: string, requestReplacement: boolean): Promise<{ lost: boolean }> =>
      request<{ lost: boolean }>(`/organizations/${orgId}/libraries/${libraryId}/circulation/loans/${loanId}/lost`, {
        method: 'POST',
        body: JSON.stringify({ requestReplacement }),
      }),
    undoReturn: async (orgId: string, libraryId: string, loanId: string): Promise<{ undone: boolean }> =>
      request(`/organizations/${orgId}/libraries/${libraryId}/circulation/loans/${loanId}/undo-return`, { method: 'POST' }),
    createReservation: async (
      orgId: string,
      libraryId: string,
      body: CreateReservationRequest,
    ): Promise<ReservationDto> => {
      return request<ReservationDto>(`/organizations/${orgId}/libraries/${libraryId}/circulation/reservations`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
    },
    markReadyForPickup: async (
      orgId: string,
      libraryId: string,
      reservationId: string,
      body: ReadyForPickupRequest = {},
    ): Promise<ReservationDto> => {
      return request<ReservationDto>(
        `/organizations/${orgId}/libraries/${libraryId}/circulation/reservations/${reservationId}/ready-for-pickup`,
        {
          method: 'POST',
          body: JSON.stringify(body),
        },
      );
    },
    cancelReservation: async (
      orgId: string,
      libraryId: string,
      reservationId: string,
    ): Promise<ReservationDto> => {
      return request<ReservationDto>(
        `/organizations/${orgId}/libraries/${libraryId}/circulation/reservations/${reservationId}/cancel`,
        {
          method: 'POST',
        },
      );
    },
    extendLoan: async (
      orgId: string,
      libraryId: string,
      loanId: string,
    ): Promise<LoanDto> => {
      return request<LoanDto>(`/organizations/${orgId}/libraries/${libraryId}/circulation/loans/${loanId}/extend`, {
        method: 'POST',
      });
    },
    processExpiries: async (
      orgId: string,
      libraryId: string,
    ): Promise<{ expiredCount: number; reassignedCount: number }> => {
      return request(`/organizations/${orgId}/libraries/${libraryId}/circulation/reservations/process-expiries`, {
        method: 'POST',
      });
    },
    getLoans: async (
      orgId: string,
      libraryId: string,
      params?: { readerUserId?: string; status?: string; dueToday?: boolean; search?: string; limit?: number; offset?: number },
    ): Promise<{ items: LoanDto[]; total: number }> => {
      const q = new URLSearchParams();
      if (params?.readerUserId) q.set('readerUserId', params.readerUserId);
      if (params?.status) q.set('status', params.status);
      if (params?.dueToday) q.set('dueToday', 'true');
      if (params?.search) q.set('search', params.search);
      if (params?.limit) q.set('limit', String(params.limit));
      if (params?.offset) q.set('offset', String(params.offset));
      const qs = q.toString() ? `?${q.toString()}` : '';
      return request(`/organizations/${orgId}/libraries/${libraryId}/circulation/loans${qs}`);
    },
    getReservations: async (
      orgId: string,
      libraryId: string,
      params?: { readerUserId?: string; editionId?: string; status?: string; limit?: number; offset?: number },
    ): Promise<{ items: ReservationDto[]; total: number }> => {
      const q = new URLSearchParams();
      if (params?.readerUserId) q.set('readerUserId', params.readerUserId);
      if (params?.editionId) q.set('editionId', params.editionId);
      if (params?.status) q.set('status', params.status);
      if (params?.limit) q.set('limit', String(params.limit));
      if (params?.offset) q.set('offset', String(params.offset));
      const qs = q.toString() ? `?${q.toString()}` : '';
      return request(`/organizations/${orgId}/libraries/${libraryId}/circulation/reservations${qs}`);
    },
    getStats: async (
      orgId: string,
      libraryId: string,
    ): Promise<CirculationDeskStatsResponse> => {
      return request<CirculationDeskStatsResponse>(
        `/organizations/${orgId}/libraries/${libraryId}/circulation/stats`,
      );
    },
    getMyCirculation: async (
      orgId: string,
      libraryId: string,
    ): Promise<{
      activeLoans: LoanDto[];
      reservations: ReservationDto[];
      stats: {
        activeLoansCount: number;
        maxActiveLoans: number;
        pendingReservationsCount: number;
        maxPendingReservations: number;
      };
    }> => {
      return request(`/organizations/${orgId}/libraries/${libraryId}/circulation/my-circulation`);
    },
    getPolicy: async (
      orgId: string,
      libraryId: string,
    ): Promise<CirculationPolicyDto> => {
      return request<CirculationPolicyDto>(
        `/organizations/${orgId}/libraries/${libraryId}/circulation/policy`,
      );
    },
    updatePolicy: async (
      orgId: string,
      libraryId: string,
      body: Partial<CirculationPolicyDto>,
    ): Promise<CirculationPolicyDto> => {
      return request<CirculationPolicyDto>(
        `/organizations/${orgId}/libraries/${libraryId}/circulation/policy`,
        {
          method: 'PUT',
          body: JSON.stringify(body),
        },
      );
    },
  },
  openingHours: {
    get: async (orgId: string, libraryId: string): Promise<OpeningHoursDto> =>
      request<OpeningHoursDto>(`/organizations/${orgId}/libraries/${libraryId}/opening-hours`),
    update: async (
      orgId: string,
      libraryId: string,
      body: UpdateOpeningHoursRequest,
    ): Promise<UpdateOpeningHoursResponse> =>
      request<UpdateOpeningHoursResponse>(`/organizations/${orgId}/libraries/${libraryId}/opening-hours`, {
        method: 'PUT',
        body: JSON.stringify(body),
      }),
  },
  /** The signed-in reader's private want-to-read list. */
  reportSchedules: {
    list: async (orgId: string, libraryId: string): Promise<ReportSchedulesResponse> =>
      request<ReportSchedulesResponse>(`/organizations/${orgId}/libraries/${libraryId}/report-schedules`),
    create: async (orgId: string, libraryId: string, body: CreateReportScheduleRequest): Promise<ReportScheduleDto> =>
      request<ReportScheduleDto>(`/organizations/${orgId}/libraries/${libraryId}/report-schedules`, {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    setActive: async (orgId: string, libraryId: string, scheduleId: string, active: boolean): Promise<ReportScheduleDto> =>
      request<ReportScheduleDto>(`/organizations/${orgId}/libraries/${libraryId}/report-schedules/${scheduleId}`, {
        method: 'PUT',
        body: JSON.stringify({ active }),
      }),
    remove: async (orgId: string, libraryId: string, scheduleId: string): Promise<void> =>
      request<void>(`/organizations/${orgId}/libraries/${libraryId}/report-schedules/${scheduleId}`, { method: 'DELETE' }),
    sendNow: async (orgId: string, libraryId: string, scheduleId: string): Promise<{ sentTo: number }> =>
      request<{ sentTo: number }>(`/organizations/${orgId}/libraries/${libraryId}/report-schedules/${scheduleId}/send`, {
        method: 'POST',
      }),
  },
  /** The signed-in reader's own. */
  savedSearches: {
    list: async (orgId: string, libraryId: string): Promise<SavedSearchesResponse> =>
      request<SavedSearchesResponse>(`/organizations/${orgId}/libraries/${libraryId}/saved-searches`),
    create: async (orgId: string, libraryId: string, body: Partial<SavedSearchCriteria>): Promise<SavedSearchDto> =>
      request<SavedSearchDto>(`/organizations/${orgId}/libraries/${libraryId}/saved-searches`, {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    setAlerts: async (orgId: string, libraryId: string, searchId: string, alertsOn: boolean): Promise<SavedSearchDto> =>
      request<SavedSearchDto>(`/organizations/${orgId}/libraries/${libraryId}/saved-searches/${searchId}`, {
        method: 'PUT',
        body: JSON.stringify({ alertsOn }),
      }),
    remove: async (orgId: string, libraryId: string, searchId: string): Promise<void> =>
      request<void>(`/organizations/${orgId}/libraries/${libraryId}/saved-searches/${searchId}`, { method: 'DELETE' }),
  },
  wishlist: {
    list: async (orgId: string, libraryId: string): Promise<WishlistItemDto[]> =>
      request<WishlistItemDto[]>(`/organizations/${orgId}/libraries/${libraryId}/wishlist`),
    add: async (orgId: string, libraryId: string, bookId: string): Promise<void> =>
      request<void>(`/organizations/${orgId}/libraries/${libraryId}/wishlist/${bookId}`, { method: 'PUT' }),
    remove: async (orgId: string, libraryId: string, bookId: string): Promise<void> =>
      request<void>(`/organizations/${orgId}/libraries/${libraryId}/wishlist/${bookId}`, { method: 'DELETE' }),
  },
  /** The signed-in reader's own history and goal; staff can't see anyone else's. */
  reading: {
    getYear: async (orgId: string, libraryId: string, year?: number): Promise<ReadingYearDto> => {
      const qs = year ? `?year=${year}` : '';
      return request<ReadingYearDto>(`/organizations/${orgId}/libraries/${libraryId}/reading${qs}`);
    },
    setGoal: async (orgId: string, libraryId: string, target: number | null): Promise<ReadingYearDto> =>
      request<ReadingYearDto>(`/organizations/${orgId}/libraries/${libraryId}/reading/goal`, {
        method: 'PUT',
        body: JSON.stringify({ target }),
      }),
    setKeepHistory: async (orgId: string, libraryId: string, keepHistory: boolean): Promise<ReadingYearDto> =>
      request<ReadingYearDto>(`/organizations/${orgId}/libraries/${libraryId}/reading/preferences`, {
        method: 'PUT',
        body: JSON.stringify({ keepHistory }),
      }),
    clearHistory: async (orgId: string, libraryId: string): Promise<ReadingYearDto> =>
      request<ReadingYearDto>(`/organizations/${orgId}/libraries/${libraryId}/reading/history`, { method: 'DELETE' }),
    download: async (orgId: string, libraryId: string): Promise<string> =>
      downloadFile(`/organizations/${orgId}/libraries/${libraryId}/reading/history.csv`, 'my-reading.csv'),
  },
  libraryCard: {
    getMine: async (orgId: string, libraryId: string): Promise<LibraryCardDto> =>
      request<LibraryCardDto>(`/organizations/${orgId}/libraries/${libraryId}/card/me`),
    reissueMine: async (orgId: string, libraryId: string): Promise<LibraryCardDto> =>
      request<LibraryCardDto>(`/organizations/${orgId}/libraries/${libraryId}/card/me/reissue`, { method: 'POST' }),
    /** Staff only: look up a scanned or typed card number. */
    lookup: async (orgId: string, libraryId: string, cardNumber: string): Promise<LibraryCardLookupDto> =>
      request<LibraryCardLookupDto>(
        `/organizations/${orgId}/libraries/${libraryId}/card/lookup/${encodeURIComponent(cardNumber.trim())}`,
      ),
  },
  wallet: {
    getMyWallet: async (orgId: string, libraryId: string): Promise<WalletDto> => {
      return request<WalletDto>(`/organizations/${orgId}/libraries/${libraryId}/wallets/me`);
    },
    getMyTransactions: async (
      orgId: string,
      libraryId: string,
      params?: { limit?: number; offset?: number },
    ): Promise<{ items: WalletTransactionDto[]; total: number; balance: number }> => {
      const q = new URLSearchParams();
      if (params?.limit) q.set('limit', String(params.limit));
      if (params?.offset) q.set('offset', String(params.offset));
      const qs = q.toString() ? `?${q.toString()}` : '';
      return request(`/organizations/${orgId}/libraries/${libraryId}/wallets/me/transactions${qs}`);
    },
    topUp: async (
      orgId: string,
      libraryId: string,
      body: TopUpRequest,
    ): Promise<{ wallet: WalletDto; transaction: WalletTransactionDto; isDuplicate: boolean }> => {
      return request(`/organizations/${orgId}/libraries/${libraryId}/wallets/me/top-up`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
    },
  },
  fines: {
    chargeDamageFee: async (orgId: string, libraryId: string, loanId: string): Promise<FineDto> =>
      request<FineDto>(`/organizations/${orgId}/libraries/${libraryId}/fines/damage/${loanId}`, { method: 'POST' }),
    getRules: async (orgId: string, libraryId: string): Promise<FineRulesResponse> =>
      request<FineRulesResponse>(`/organizations/${orgId}/libraries/${libraryId}/fines/rules`),
    updateRules: async (orgId: string, libraryId: string, body: FineRulesDto): Promise<FineRulesResponse> =>
      request<FineRulesResponse>(`/organizations/${orgId}/libraries/${libraryId}/fines/rules`, {
        method: 'PUT',
        body: JSON.stringify(body),
      }),
    getEvents: async (orgId: string, libraryId: string): Promise<FineEventDto[]> =>
      request<FineEventDto[]>(`/organizations/${orgId}/libraries/${libraryId}/fines/events`),
    createEvent: async (orgId: string, libraryId: string, body: CreateFineEventRequest): Promise<FineEventDto> =>
      request<FineEventDto>(`/organizations/${orgId}/libraries/${libraryId}/fines/events`, {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    cancelEvent: async (orgId: string, libraryId: string, eventId: string): Promise<{ cancelled: boolean }> =>
      request<{ cancelled: boolean }>(`/organizations/${orgId}/libraries/${libraryId}/fines/events/${eventId}/cancel`, {
        method: 'POST',
      }),
    getWaiverRequests: async (orgId: string, libraryId: string): Promise<WaiverRequestDto[]> =>
      request<WaiverRequestDto[]>(`/organizations/${orgId}/libraries/${libraryId}/fines/waiver-requests`),
    requestWaiver: async (orgId: string, libraryId: string, body: { fineIds: string[]; message: string }): Promise<WaiverRequestDto> =>
      request<WaiverRequestDto>(`/organizations/${orgId}/libraries/${libraryId}/fines/waiver-requests`, {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    decideWaiverRequest: async (orgId: string, libraryId: string, requestId: string, body: DecideWaiverRequest): Promise<WaiverRequestDto> =>
      request<WaiverRequestDto>(`/organizations/${orgId}/libraries/${libraryId}/fines/waiver-requests/${requestId}/decide`, {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    getFines: async (
      orgId: string,
      libraryId: string,
      params?: { readerUserId?: string; status?: string; fineType?: string; loanId?: string; limit?: number; offset?: number },
    ): Promise<{ items: FineDto[]; total: number; totalOutstanding: number }> => {
      const q = new URLSearchParams();
      if (params?.readerUserId) q.set('readerUserId', params.readerUserId);
      if (params?.status) q.set('status', params.status);
      if (params?.fineType) q.set('fineType', params.fineType);
      if (params?.loanId) q.set('loanId', params.loanId);
      if (params?.limit) q.set('limit', String(params.limit));
      if (params?.offset) q.set('offset', String(params.offset));
      const qs = q.toString() ? `?${q.toString()}` : '';
      return request(`/organizations/${orgId}/libraries/${libraryId}/fines${qs}`);
    },
    createManualFine: async (
      orgId: string,
      libraryId: string,
      body: CreateManualFineRequest,
    ): Promise<FineDto> => {
      return request<FineDto>(`/organizations/${orgId}/libraries/${libraryId}/fines`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
    },
    payFine: async (
      orgId: string,
      libraryId: string,
      fineId: string,
      body?: PayFineRequest,
    ): Promise<{ fine: FineDto; newWalletBalance: number }> => {
      return request(`/organizations/${orgId}/libraries/${libraryId}/fines/${fineId}/pay`, {
        method: 'POST',
        body: JSON.stringify(body || {}),
      });
    },
    waiveFines: async (orgId: string, libraryId: string, body: WaiveFinesRequest): Promise<WaiveFinesResponse> =>
      request<WaiveFinesResponse>(`/organizations/${orgId}/libraries/${libraryId}/fines/batch-waive`, {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    undoWaive: async (orgId: string, libraryId: string, fineIds: string[]): Promise<{ undone: boolean }> =>
      request(`/organizations/${orgId}/libraries/${libraryId}/fines/undo-waive`, {
        method: 'POST',
        body: JSON.stringify({ fineIds }),
      }),
    waiveFine: async (
      orgId: string,
      libraryId: string,
      fineId: string,
      body: WaiveFineRequest,
    ): Promise<FineDto> => {
      return request<FineDto>(`/organizations/${orgId}/libraries/${libraryId}/fines/${fineId}/waive`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
    },
    generateOverdueFines: async (
      orgId: string,
      libraryId: string,
    ): Promise<GenerateOverdueFinesResponse> => {
      return request<GenerateOverdueFinesResponse>(
        `/organizations/${orgId}/libraries/${libraryId}/fines/generate-overdue`,
        {
          method: 'POST',
        },
      );
    },
  },
  notifications: {
    getMyNotifications: async (
      orgId: string,
      libraryId: string,
      params?: { unreadOnly?: boolean; limit?: number; offset?: number },
    ): Promise<{ items: NotificationDto[]; total: number; unreadCount: number }> => {
      const q = new URLSearchParams();
      if (params?.unreadOnly) q.set('unreadOnly', 'true');
      if (params?.limit) q.set('limit', String(params.limit));
      if (params?.offset) q.set('offset', String(params.offset));
      const qs = q.toString() ? `?${q.toString()}` : '';
      return request(`/organizations/${orgId}/libraries/${libraryId}/notifications${qs}`);
    },
    markAsRead: async (
      orgId: string,
      libraryId: string,
      notificationId: string,
    ): Promise<NotificationDto> => {
      return request<NotificationDto>(
        `/organizations/${orgId}/libraries/${libraryId}/notifications/${notificationId}/read`,
        {
          method: 'POST',
        },
      );
    },
    markAllAsRead: async (
      orgId: string,
      libraryId: string,
    ): Promise<{ affectedCount: number }> => {
      return request(
        `/organizations/${orgId}/libraries/${libraryId}/notifications/read-all`,
        {
          method: 'POST',
        },
      );
    },
    getPreferences: async (orgId: string, libraryId: string): Promise<NotificationPreferencesDto> => {
      return request(`/organizations/${orgId}/libraries/${libraryId}/notifications/preferences`);
    },
    updatePreferences: async (
      orgId: string,
      libraryId: string,
      changes: Partial<NotificationPreferencesDto>,
    ): Promise<NotificationPreferencesDto> => {
      return request(`/organizations/${orgId}/libraries/${libraryId}/notifications/preferences`, {
        method: 'PUT',
        body: JSON.stringify(changes),
      });
    },
  },
  auditLogs: {
    getAuditLogs: async (
      orgId: string,
      libraryId: string,
      params?: { actorUserId?: string; action?: string; entityType?: string; limit?: number; offset?: number },
    ): Promise<{ items: SystemAuditLogDto[]; total: number }> => {
      const q = new URLSearchParams();
      if (params?.actorUserId) q.set('actorUserId', params.actorUserId);
      if (params?.action) q.set('action', params.action);
      if (params?.entityType) q.set('entityType', params.entityType);
      if (params?.limit) q.set('limit', String(params.limit));
      if (params?.offset) q.set('offset', String(params.offset));
      const qs = q.toString() ? `?${q.toString()}` : '';
      return request(`/organizations/${orgId}/libraries/${libraryId}/audit-logs${qs}`);
    },
  },
  jobs: {
    runOverdueFines: async (orgId: string, libraryId: string): Promise<JobRunResultDto> => {
      return request<JobRunResultDto>(`/organizations/${orgId}/libraries/${libraryId}/jobs/run-overdue-fines`, {
        method: 'POST',
      });
    },
    runHoldExpiries: async (orgId: string, libraryId: string): Promise<JobRunResultDto> => {
      return request<JobRunResultDto>(`/organizations/${orgId}/libraries/${libraryId}/jobs/run-hold-expiries`, {
        method: 'POST',
      });
    },
    runDueDateReminders: async (orgId: string, libraryId: string): Promise<JobRunResultDto> => {
      return request<JobRunResultDto>(`/organizations/${orgId}/libraries/${libraryId}/jobs/run-due-date-reminders`, {
        method: 'POST',
      });
    },
    runNotificationDeliveries: async (orgId: string, libraryId: string): Promise<JobRunResultDto> => {
      return request<JobRunResultDto>(
        `/organizations/${orgId}/libraries/${libraryId}/jobs/run-notification-deliveries`,
        {
          method: 'POST',
        },
      );
    },
    getStatus: async (orgId: string, libraryId: string): Promise<{ activeRunningJobs: string[] }> => {
      return request(`/organizations/${orgId}/libraries/${libraryId}/jobs/status`);
    },
  },
  community: {
    getPolicy: async (orgId: string, libraryId?: string): Promise<ReviewPolicyConfigDto> => {
      const q = libraryId ? `?libraryId=${libraryId}` : '';
      return request(`/organizations/${orgId}/community/policy${q}`);
    },
    updatePolicy: async (
      orgId: string,
      libraryId: string,
      dto: { requireBorrowHistory?: boolean; minAccountAgeDays?: number },
    ): Promise<ReviewPolicyConfigDto> => {
      return request(`/organizations/${orgId}/community/policy?libraryId=${libraryId}`, {
        method: 'PUT',
        body: JSON.stringify(dto),
      });
    },
    checkEligibility: async (
      orgId: string,
      bookId: string,
      libraryId?: string,
    ): Promise<ReviewEligibilityDto> => {
      const q = libraryId ? `&libraryId=${libraryId}` : '';
      return request(`/organizations/${orgId}/community/reviews/eligibility?bookId=${bookId}${q}`);
    },
    getReviewsForBook: async (orgId: string, bookId: string): Promise<ReviewDto[]> => {
      return request(`/organizations/${orgId}/community/reviews/book/${bookId}`);
    },
    createReview: async (
      orgId: string,
      body: CreateReviewRequest & { libraryId?: string },
    ): Promise<ReviewDto> => {
      return request(`/organizations/${orgId}/community/reviews`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
    },
    voteReview: async (
      orgId: string,
      reviewId: string,
      vote: 1 | -1 | 0,
    ): Promise<{ upvotesCount: number; downvotesCount: number; score: number; userVote: number }> => {
      return request(`/organizations/${orgId}/community/reviews/${reviewId}/vote`, {
        method: 'POST',
        body: JSON.stringify({ vote }),
      });
    },
    moderateReview: async (
      orgId: string,
      reviewId: string,
      body: ModerateReviewRequest,
    ): Promise<ReviewDto> => {
      return request(`/organizations/${orgId}/community/reviews/${reviewId}/moderate`, {
        method: 'PUT',
        body: JSON.stringify(body),
      });
    },
    createComment: async (
      orgId: string,
      reviewId: string,
      body: CreateReviewCommentRequest,
    ): Promise<ReviewCommentDto> => {
      return request(`/organizations/${orgId}/community/reviews/${reviewId}/comments`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
    },
    getComments: async (orgId: string, reviewId: string): Promise<ReviewCommentDto[]> => {
      return request(`/organizations/${orgId}/community/reviews/${reviewId}/comments`);
    },
    getCollections: async (orgId: string): Promise<CollectionDto[]> => {
      return request(`/organizations/${orgId}/community/collections`);
    },
    createCollection: async (
      orgId: string,
      body: CreateCollectionRequest,
    ): Promise<CollectionDto> => {
      return request(`/organizations/${orgId}/community/collections`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
    },
    getCollectionDetails: async (orgId: string, collectionId: string): Promise<CollectionDto> => {
      return request(`/organizations/${orgId}/community/collections/${collectionId}`);
    },
    updateCollection: async (
      orgId: string,
      collectionId: string,
      body: UpdateCollectionRequest,
    ): Promise<CollectionDto> => {
      return request(`/organizations/${orgId}/community/collections/${collectionId}`, {
        method: 'PUT',
        body: JSON.stringify(body),
      });
    },
    addBookToCollection: async (
      orgId: string,
      collectionId: string,
      bookId: string,
    ): Promise<CollectionDto> => {
      return request(`/organizations/${orgId}/community/collections/${collectionId}/books`, {
        method: 'POST',
        body: JSON.stringify({ bookId }),
      });
    },
    removeBookFromCollection: async (
      orgId: string,
      collectionId: string,
      bookId: string,
    ): Promise<CollectionDto> => {
      return request(`/organizations/${orgId}/community/collections/${collectionId}/books/${bookId}`, {
        method: 'DELETE',
      });
    },
    reorderCollectionBooks: async (
      orgId: string,
      collectionId: string,
      bookIds: string[],
    ): Promise<CollectionDto> => {
      return request(`/organizations/${orgId}/community/collections/${collectionId}/reorder`, {
        method: 'PUT',
        body: JSON.stringify({ bookIds }),
      });
    },
    deleteCollection: async (orgId: string, collectionId: string): Promise<void> => {
      await request(`/organizations/${orgId}/community/collections/${collectionId}`, {
        method: 'DELETE',
      });
    },
    getBadges: async (orgId: string): Promise<BadgeDto[]> => {
      return request(`/organizations/${orgId}/community/badges`);
    },
    getMyBadges: async (orgId: string): Promise<ReaderBadgeDto[]> => {
      return request(`/organizations/${orgId}/community/badges/my`);
    },
    getUserBadges: async (orgId: string, userId: string): Promise<ReaderBadgeDto[]> => {
      return request(`/organizations/${orgId}/community/badges/user/${userId}`);
    },
    awardBadge: async (orgId: string, body: AwardBadgeRequest): Promise<ReaderBadgeDto> => {
      return request(`/organizations/${orgId}/community/badges/award`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
    },
    getDeepLinkCollection: async (
      orgId: string,
      collectionId: string,
    ): Promise<SharedCollectionResponse> => {
      return request(`/organizations/${orgId}/community/deep-link/collection/${collectionId}`);
    },
    getDeepLinkReview: async (
      orgId: string,
      reviewId: string,
    ): Promise<SharedReviewResponse> => {
      return request(`/organizations/${orgId}/community/deep-link/review/${reviewId}`);
    },
  },
  libraries: {
    getDirectory: async (): Promise<LibraryDirectoryEntryDto[]> => {
      return request('/libraries/directory');
    },
    getMyLibraries: async (): Promise<UserLibraryMembershipDto[]> => {
      return request('/libraries/me');
    },
    submitAccessRequest: async (
      libraryId: string,
      body: CreateAccessRequestRequest,
    ): Promise<ReaderAccessRequestDto> => {
      return request(`/libraries/${libraryId}/access-requests`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
    },
    getAccessRequests: async (
      orgId: string,
      libraryId: string,
    ): Promise<ReaderAccessRequestDto[]> => {
      return request(`/organizations/${orgId}/libraries/${libraryId}/access-requests`);
    },
    approveAccessRequest: async (
      orgId: string,
      libraryId: string,
      requestId: string,
    ): Promise<ReaderAccessRequestDto> => {
      return request(`/organizations/${orgId}/libraries/${libraryId}/access-requests/${requestId}/approve`, {
        method: 'POST',
      });
    },
    rejectAccessRequest: async (
      orgId: string,
      libraryId: string,
      requestId: string,
      body?: ReviewAccessRequestRequest,
    ): Promise<ReaderAccessRequestDto> => {
      return request(`/organizations/${orgId}/libraries/${libraryId}/access-requests/${requestId}/reject`, {
        method: 'POST',
        body: JSON.stringify(body || {}),
      });
    },
  },
};

