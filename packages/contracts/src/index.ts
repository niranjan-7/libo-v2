/**
 * Shared Contracts & Enums for Library Platform
 */

// ==========================================
// 1. HEALTH & CONNECTIVITY
// ==========================================
export type HealthStatus = 'ok' | 'degraded' | 'down';

export interface DatabaseHealthInfo {
  controlPlane: 'connected' | 'disconnected';
  latencyMs?: number;
  /** True when the database answered, but slower than the health threshold. */
  slow?: boolean;
  message?: string;
}

export interface HealthResponse {
  status: HealthStatus;
  timestamp: string;
  uptime: number;
  environment: string;
  version: string;
  database: DatabaseHealthInfo;
}

// ==========================================
// 2. ROLES & PERMISSIONS
// ==========================================
export enum OrgRole {
  OWNER = 'OWNER',
  ADMIN = 'ADMIN',
  MEMBER = 'MEMBER',
}

export enum LibraryRole {
  LIBRARIAN = 'LIBRARIAN',
  READER = 'READER',
}

// ==========================================
// 3. DOMAIN ENUMS
// ==========================================
export enum CopyStatus {
  AVAILABLE = 'AVAILABLE',
  ON_HOLD = 'ON_HOLD',
  LOANED = 'LOANED',
  LOST = 'LOST',
  DAMAGED = 'DAMAGED',
  WITHDRAWN = 'WITHDRAWN',
  /** On its way to another branch */
  IN_TRANSIT = 'IN_TRANSIT',
}

export enum CopyCondition {
  NEW = 'NEW',
  GOOD = 'GOOD',
  MINOR_WEAR = 'MINOR_WEAR',
  DAMAGED = 'DAMAGED',
}

export enum ReservationStatus {
  WAITLISTED = 'WAITLISTED',
  ALLOCATED = 'ALLOCATED',
  READY_FOR_PICKUP = 'READY_FOR_PICKUP',
  FULFILLED = 'FULFILLED',
  EXPIRED = 'EXPIRED',
  CANCELLED = 'CANCELLED',
}

export enum LoanStatus {
  ACTIVE = 'ACTIVE',
  RETURNED = 'RETURNED',
  OVERDUE = 'OVERDUE',
  LOST = 'LOST',
}

export enum FineStatus {
  UNPAID = 'UNPAID',
  PARTIALLY_PAID = 'PARTIALLY_PAID',
  PAID = 'PAID',
  WAIVED = 'WAIVED',
}

export enum FineType {
  OVERDUE_DAILY = 'OVERDUE_DAILY',
  LOST_ITEM = 'LOST_ITEM',
  DAMAGE_FEE = 'DAMAGE_FEE',
  MANUAL_CHARGE = 'MANUAL_CHARGE',
}

export enum WalletTransactionType {
  TOPUP = 'TOPUP',
  EXTENSION_FEE = 'EXTENSION_FEE',
  FINE_SETTLEMENT = 'FINE_SETTLEMENT',
  MANUAL_ADJUSTMENT = 'MANUAL_ADJUSTMENT',
  MEMBERSHIP_FEE = 'MEMBERSHIP_FEE',
}

export enum LedgerDirection {
  CREDIT = 'CREDIT',
  DEBIT = 'DEBIT',
}

// ==========================================
// 4. AUTH & ORG CONTRACTS
// ==========================================
export interface UserDto {
  userId: string;
  email: string;
  displayName: string;
  status: string;
  createdAt: string;
}

export interface OrganizationDto {
  organizationId: string;
  name: string;
  slug: string;
  status: string;
  createdAt: string;
}

export interface LibraryDto {
  libraryId: string;
  name: string;
  slug: string;
  timezone: string;
  status: string;
  createdAt: string;
}

export interface RegisterRequest {
  email: string;
  password: string;
  displayName: string;
}

export interface LoginRequest {
  email: string;
  password: string;
}

export interface AuthResponse {
  user: UserDto;
  token: string;
  /** An owner or admin who can do nothing else until they set up two-step sign-in */
  mustSetUpTwoFactor: boolean;
  organizations: Array<{
    organization: OrganizationDto;
    role: OrgRole;
  }>;
}

/** The password was right, but a code is needed too. */
export interface TwoFactorChallenge {
  challenge: string;
}

export type LoginResponse = AuthResponse | TwoFactorChallenge;

export interface SessionDto {
  sessionId: string;
  /** "Chrome on Windows" */
  device: string;
  signedInAt: string;
  lastSeenAt: string;
  current: boolean;
}

export interface SecurityDto {
  twoFactorEnabled: boolean;
  /** Owners and admins, where the server asks for it: it can't be turned off */
  twoFactorRequired: boolean;
  recoveryCodesLeft: number;
  sessions: SessionDto[];
}

export interface TwoFactorSetupDto {
  /** For typing into the app by hand */
  secret: string;
  /** For the QR code */
  uri: string;
}

/** Shown once; only their hashes are stored. */
export interface RecoveryCodesDto {
  recoveryCodes: string[];
}

/** The same whether or not the address has an account */
export interface ForgotPasswordResponse {
  /** False when this server can't send email, so staff have to be asked */
  emailAvailable: boolean;
}

export interface AccountDeletionDto {
  /** What has to be settled first */
  blockers: string[];
  /** What would be lost */
  warnings: string[];
}

/** An organization its owner wants to hand over */
export interface OwnershipOfferDto {
  organizationId: string;
  organizationName: string;
  fromUserId: string;
  fromName: string;
  toUserId: string;
  toName: string;
  expiresAt: string;
}

export interface CreateOrganizationRequest {
  name: string;
  slug: string;
  initialLibraryName?: string;
  timezone?: string;
}

export interface CreateLibraryRequest {
  name: string;
  slug: string;
  timezone?: string;
}

export interface InviteMemberRequest {
  email: string;
  proposedRole: OrgRole | 'LIBRARIAN';
  targetLibraryId?: string;
}

export interface AcceptInviteRequest {
  token: string;
}

export interface OrganizationDetailsResponse {
  organization: OrganizationDto;
  role: OrgRole;
  libraries: LibraryDto[];
}

export interface OrganizationMemberDto {
  userId: string;
  email: string;
  displayName: string;
  role: string;
  libraryRole?: string;
  status: string;
  joinedAt: string;
}

export interface UpdateMemberAccessRequest {
  role?: OrgRole | 'OWNER' | 'ADMIN' | 'MEMBER' | 'LIBRARIAN' | 'READER' | string;
  status?: 'ACTIVE' | 'SUSPENDED';
  targetLibraryId?: string;
}

// ==========================================
// 5. CATALOG & PHYSICAL INVENTORY CONTRACTS
// ==========================================
export interface AuthorDto {
  authorId: string;
  name: string;
  biography?: string;
}

export interface PublisherDto {
  publisherId: string;
  name: string;
}

export interface CategoryDto {
  categoryId: string;
  name: string;
}

export interface LocationDto {
  locationId: string;
  libraryId: string;
  floorId: string;
  parentLocationId?: string | null;
  locationType: 'ZONE' | 'RACK' | 'SHELF' | 'SERVICE_DESK' | 'RETURNS_DESK';
  code: string;
  name: string;
}

export interface BookCopyDto {
  copyId: string;
  libraryId: string;
  editionId: string;
  barcode: string;
  status: CopyStatus;
  condition: CopyCondition;
  homeLocation: LocationDto;
  currentLocation?: LocationDto | null;
  bookId: string;
  bookTitle: string;
  editionLabel: string;
  format: string;
  isbn?: string;
  authorName?: string;
  /** To be read in the library: it can't be borrowed or reserved */
  referenceOnly?: boolean;
}

export interface BookEditionDto {
  editionId: string;
  bookId: string;
  publisher: PublisherDto;
  isbn?: string;
  editionLabel: string;
  format: string;
  language: string;
  publicationDate?: string;
  replacementCost: number;
  copies?: BookCopyDto[];
}

export interface BookWorkDto {
  bookId: string;
  title: string;
  subtitle?: string;
  synopsis?: string;
  coverUrl?: string;
  status: string;
  authors: AuthorDto[];
  categories: CategoryDto[];
  editions?: BookEditionDto[];
  totalCopies: number;
  availableCopies: number;
  /** From readers' reviews; null without any */
  averageRating: number | null;
  reviewCount: number;
  publicationYear?: number;
  createdAt: string;
  /** What staff chose; null leaves it to the categories */
  audience?: Audience | null;
  /** For children, by either */
  forChildren?: boolean;
  /** Copies here that can only be read in the library */
  referenceCopies?: number;
  /** Readers who gave this library a copy and agreed to be named */
  donors?: string[];
}

export interface CatalogQueryParams {
  search?: string;
  category?: string;
  status?: string;
  sort?: 'relevance' | 'title' | 'year';
  limit?: number;
  offset?: number;
  /** Only books whose first copy reached this library in the last N days. */
  addedWithinDays?: number;
  author?: string;
  /** These describe one edition: a French hardcover from the 1990s is not a French paperback and an English hardcover. */
  language?: string;
  format?: string;
  yearFrom?: number;
  yearTo?: number;
}

export interface CatalogSearchResponse {
  items: BookWorkDto[];
  total: number;
  limit: number;
  offset: number;
  /** Nothing matched, but this title or author is close to what was typed */
  didYouMean?: string;
}

/** What the catalog can be filtered by, most common first */
export interface CatalogFacetsDto {
  genres: string[];
  languages: string[];
  formats: string[];
  years: { from: number; to: number } | null;
}

export type CatalogSuggestionDto =
  | { kind: 'BOOK'; bookId: string; text: string; detail: string | null }
  | { kind: 'AUTHOR' | 'GENRE'; text: string };

/** Another branch with a copy on the shelf, for a reader */
export interface BranchCopiesDto {
  libraryId: string;
  libraryName: string;
  /** The reader is a member there, so they can place a hold and collect it there */
  member: boolean;
  editions: { editionId: string; editionLabel: string; available: number }[];
}

export interface SendHereResponse {
  hold: ReservationDto;
  /** False: the hold is placed, but nobody could be asked for a copy */
  asked: boolean;
}

/** Book details found on Open Library for one ISBN. `found: false` means nothing matched. */
export interface BookLookupResult {
  isbn: string;
  found: boolean;
  title?: string;
  subtitle?: string;
  authors: string[];
  publisher?: string;
  publicationYear?: number;
  pages?: number;
  synopsis?: string;
  coverUrl?: string;
  /** Present when this ISBN is already in the library's catalog. */
  existingBookId?: string;
}

/** One book to add. A known ISBN only adds copies to the existing edition. */
export interface CatalogImportRow {
  isbn?: string;
  title: string;
  authors: string[];
  category?: string;
  publisher?: string;
  publicationYear?: number;
  format?: string;
  language?: string;
  synopsis?: string;
  coverUrl?: string;
  replacementCost?: number;
  copies: number;
  pages?: number;
  /** The purchase suggestion this book was ordered for; importing it closes the suggestion. */
  suggestionId?: string;
  /** The accepted donation this book is; importing it thanks the donor. */
  donationId?: string;
  /** Shelf code such as F1-RA-S2; the library's first shelf when left out. */
  shelfCode?: string;
}

export interface CatalogImportRequest {
  rows: CatalogImportRow[];
  /** Look up a cover on Open Library for new books that have none. Default true. */
  findCovers?: boolean;
}

export interface CatalogImportRowResult {
  /** 1-based position in the request. */
  row: number;
  title: string;
  status: 'created' | 'copies_added' | 'error';
  bookId?: string;
  barcodes: string[];
  message?: string;
}

export interface CatalogImportResponse {
  created: number;
  copiesAdded: number;
  failed: number;
  results: CatalogImportRowResult[];
}

export interface CoverRefreshResponse {
  /** Books without a cover that were looked up in this call. */
  checked: number;
  found: number;
  /** Books still without a cover that this call did not get to. */
  remaining: number;
}

export type FloorPlanVersionStatus = 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';
export type SpatialElementType = 'RACK' | 'WALL' | 'DOOR' | 'DESK';

export interface LibraryFloorDto {
  floorId: string;
  libraryId: string;
  name: string;
  floorNumber: number;
  canvasWidth: number;
  canvasHeight: number;
  coordinateUnit: string;
}

export interface CreateFloorRequest {
  name: string;
  floorNumber: number;
  canvasWidth?: number;
  canvasHeight?: number;
}

export interface UpdateFloorRequest {
  name?: string;
  canvasWidth?: number;
  canvasHeight?: number;
}

export interface SpatialLayoutElementDto {
  elementId: string;
  versionId: string;
  elementType: SpatialElementType | string;
  label?: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  zIndex: number;
  linkedLocationId?: string | null;
  linkedRackCode?: string | null;
  properties?: Record<string, any>;
  hasBooks?: boolean;
  availableCopiesCount?: number;
}

export interface FloorPlanVersionDto {
  versionId: string;
  floorId: string;
  versionNumber: number;
  status: FloorPlanVersionStatus;
  createdByUserId: string;
  publishedAt?: string | null;
  createdAt: string;
  elementCount: number;
  elements?: SpatialLayoutElementDto[];
}

export interface SaveSpatialElementRequest {
  elementId?: string;
  elementType: SpatialElementType | string;
  label?: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation?: number;
  zIndex?: number;
  linkedLocationId?: string | null;
  properties?: Record<string, any>;
}

export interface SaveFloorPlanDraftRequest {
  elements: SaveSpatialElementRequest[];
}

export interface ValidateFloorPlanResponse {
  isValid: boolean;
  errors: string[];
  warnings: string[];
}

export interface PublishFloorPlanResponse {
  versionId: string;
  versionNumber: number;
  status: 'PUBLISHED';
  publishedAt: string;
}

export interface LogicalRackDto {
  locationId: string;
  libraryId: string;
  floorId: string;
  code: string;
  name: string;
  shelfCount: number;
  totalCopiesCount: number;
}

export interface FloorPlanFixtureDto {
  elementId: string;
  elementType: string;
  label?: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  zIndex?: number;
  properties?: Record<string, any>;
  linkedLocationId?: string | null;
  linkedRackCode?: string | null;
  hasBooks?: boolean;
  availableCopiesCount?: number;
}

export interface FloorPlanResponse {
  floorId: string;
  floorName: string;
  floorNumber: number;
  canvasWidth: number;
  canvasHeight: number;
  versionNumber: number;
  versionId?: string;
  status?: FloorPlanVersionStatus;
  fixtures: FloorPlanFixtureDto[];
}

export interface ShelfCopiesDto {
  shelfNumber: number;
  shelfLocationId: string;
  shelfCode: string;
  totalCopies: number;
  availableCopies: number;
  uniqueTitlesCount: number;
  copies: BookCopyDto[];
}

export interface RackDetailResponse {
  rackCode: string;
  rackName: string;
  rackLocationId: string;
  floorName: string;
  shelves: ShelfCopiesDto[];
}

export interface RackCirculationHeatmapDto {
  rackCode: string;
  rackName?: string;
  locationId: string;
  totalLoans: number;
  activeLoans: number;
  totalCopies: number;
  turnoverRate: number;
  heatScore: number; // Normalized 0.0 to 1.0 relative to floor peak
  topGenre?: string;
  topBookTitle?: string;
}

export interface FloorCirculationHeatmapResponse {
  floorId: string;
  floorName: string;
  floorNumber: number;
  timeRange: '30d' | '90d' | 'all';
  totalFloorLoans: number;
  peakRackCode?: string;
  peakLoanCount: number;
  racks: RackCirculationHeatmapDto[];
}

export interface InventoryStatsResponse {
  totalCopies: number;
  availableCopies: number;
  loanedCopies: number;
  exceptionsCount: number;
}

// ==========================================
// 6. CIRCULATION, LOANS & RESERVATIONS
// ==========================================
export interface CirculationPolicyDto {
  /** Also how long a renewal lasts, counted from the day it's made. */
  loanPeriodDays: number;
  maxExtensions: number;
  /** Readers can't renew while someone is waiting for the book. */
  blockRenewalWhenWaiting: boolean;
  /** Readers can't renew while they owe more than this. */
  renewalFineLimit: number;
  maxActiveLoans: number;
  maxPendingReservations: number;
  pickupWindowHours: number;
  currencyCode: string;
  dailyOverdueFineRate: number;
  /** Returned loans lose their borrower after this, unless the reader keeps their history. */
  loanHistoryYears: number;
  /** Charged in one click when a book comes back worse than it left; 0 turns the offer off */
  damageFee: number;
}

/** Library-local times, "HH:MM". */
export interface DayHoursDto {
  opensAt: string;
  closesAt: string;
}

/** A holiday or one-off closure. Days are library-local, YYYY-MM-DD, both ends included. */
export interface ClosureDto {
  name: string;
  startDate: string;
  endDate: string;
  /** Repeats on the same dates every year from startDate on. */
  yearly: boolean;
}

export interface OpeningDayDto {
  date: string;
  /** null when closed. */
  hours: DayHoursDto | null;
  /** The closure's name when a holiday, rather than the weekly hours, closes the day. */
  closedFor: string | null;
}

export interface UpdateOpeningHoursRequest {
  /** Seven entries, Sunday first; null is a day the library doesn't open. */
  weekly: (DayHoursDto | null)[];
  closures: ClosureDto[];
}

export interface OpeningHoursDto extends UpdateOpeningHoursRequest {
  /** False until hours are saved; every day then counts as open and the lists are empty. */
  configured: boolean;
  timezone: string;
  /** Today and the six days after it. */
  nextDays: OpeningDayDto[];
}

export interface UpdateOpeningHoursResponse extends OpeningHoursDto {
  /** Loans whose due date moved: off a day that is now closed, or back because its closure was removed. */
  movedLoans: number;
}

/** Whether the borrower may renew a loan right now. Staff can renew at the desk regardless. */
export interface LoanRenewalDto {
  allowed: boolean;
  /** Why not, in words for the reader. */
  reason?: string;
  /** The due date a renewal made now would give. */
  dueAt: string;
}

export interface LoanDto {
  loanId: string;
  libraryId: string;
  copyId: string;
  /** Null on old loans whose borrower has been forgotten. */
  readerUserId: string | null;
  readerName?: string;
  readerEmail?: string;
  reservationId?: string | null;
  barcode: string;
  bookTitle: string;
  authorName?: string;
  editionLabel: string;
  format: string;
  checkedOutAt: string;
  dueAt: string;
  returnedAt?: string | null;
  status: LoanStatus;
  extensionCount: number;
  isOverdue: boolean;
  /** Only on lists of loans that are still out. */
  renewal?: LoanRenewalDto;
  policySnapshot?: Record<string, any>;
}

export interface ReservationDto {
  reservationId: string;
  libraryId: string;
  readerUserId: string;
  readerName?: string;
  readerEmail?: string;
  editionId: string;
  bookTitle: string;
  authorName?: string;
  editionLabel: string;
  assignedCopyId?: string | null;
  assignedBarcode?: string | null;
  pickupLocationCode?: string | null;
  pickupLocationName?: string | null;
  status: ReservationStatus;
  /** 1 is next in line. Only while waitlisted. */
  queuePosition?: number;
  /** A rough guess from past loans of this book; null when the library has no copy to lend. */
  estimatedWaitDays?: number | null;
  createdAt: string;
  allocatedAt?: string | null;
  readyAt?: string | null;
  pickupDeadlineAt?: string | null;
  fulfilledAt?: string | null;
  cancelledAt?: string | null;
}

/** What staff noticed about a copy when it went out or came back. */
export interface CopyConditionRecord {
  /** Left out: the same as before */
  condition?: CopyCondition;
  conditionNote?: string;
  /** Keep a record even if nothing changed, so a photo can be added to it */
  recordCondition?: boolean;
}

export interface CheckoutResponse extends LoanDto {
  /** The condition record a photo can be added to, if one was made */
  conditionEntryId: string | null;
}

export interface ReturnResponse {
  /** Missing if the copy wasn't on loan */
  loan?: LoanDto;
  copyId: string;
  copyStatus: CopyStatus;
  nextReservation?: ReservationDto;
  conditionEntryId: string | null;
  /** What may be charged because the book came back worse, or null */
  damageFee: number | null;
}

export interface CheckoutRequest extends CopyConditionRecord {
  barcode: string;
  readerUserId: string;
  reservationId?: string;
}

export interface ReturnRequest extends CopyConditionRecord {
  barcode: string;
  /** Also ask for this copy to be replaced */
  requestReplacement?: boolean;
}

export interface CreateReservationRequest {
  editionId: string;
  readerUserId?: string;
}

export interface ReadyForPickupRequest {
  pickupLocationId?: string;
}

export interface CirculationDeskStatsResponse {
  activeLoansCount: number;
  overdueLoansCount: number;
  readyForPickupCount: number;
  pendingReservationsCount: number;
}

// ==========================================
// 7. FINANCIALS, WALLETS & FINES
// ==========================================
export interface WalletDto {
  walletId: string;
  libraryId: string;
  userId: string;
  currencyCode: string;
  balance: number;
  createdAt: string;
  updatedAt: string;
}

export interface WalletTransactionDto {
  transactionId: string;
  walletId: string;
  fineId?: string | null;
  loanId?: string | null;
  transactionType: WalletTransactionType;
  direction: LedgerDirection;
  amount: number;
  currencyCode: string;
  idempotencyKey: string;
  notes?: string | null;
  createdAt: string;
}

export interface TopUpRequest {
  amount: number;
  idempotencyKey?: string;
  notes?: string;
}

export interface FineDto {
  fineId: string;
  libraryId: string;
  readerUserId: string;
  readerName?: string;
  readerEmail?: string;
  loanId?: string | null;
  bookTitle?: string;
  barcode?: string;
  fineType: FineType;
  fineDate?: string | null;
  amount: number;
  outstandingAmount: number;
  status: FineStatus;
  createdAt: string;
  updatedAt: string;
}

export interface PayFineRequest {
  idempotencyKey?: string;
}

export interface WaiveFineRequest {
  reason: string;
}

export interface CreateManualFineRequest {
  readerUserId: string;
  fineType: FineType;
  amount: number;
  loanId?: string;
  notes?: string;
}

export interface GenerateOverdueFinesResponse {
  finesGeneratedCount: number;
  totalFineAmount: number;
  loansCheckedCount: number;
}

// ==========================================
// 8. NOTIFICATIONS & DELIVERIES
// ==========================================
export enum NotificationChannel {
  IN_APP = 'IN_APP',
  EMAIL = 'EMAIL',
}

export enum NotificationDeliveryStatus {
  PENDING = 'PENDING',
  SENT = 'SENT',
  FAILED = 'FAILED',
}

export interface NotificationDeliveryDto {
  deliveryId: string;
  notificationId: string;
  channel: NotificationChannel;
  status: NotificationDeliveryStatus;
  attemptCount: number;
  sentAt?: string | null;
  errorMessage?: string | null;
}

/** A book suggested under "Readers also borrowed" on a book's page. */
export interface AlsoBorrowedBookDto {
  bookId: string;
  title: string;
  authorName: string | null;
  categoryName: string | null;
  coverUrl?: string;
  /** Copies on the shelf in this library right now. */
  availableCopies: number;
  /** Copies this library holds, not counting withdrawn ones. */
  totalCopies: number;
}

/** The signed-in user's notification choices (organization-wide). */
export interface NotificationPreferencesDto {
  /** Reminders 2 days before a loan is due and while it's overdue. */
  dueDateReminders: boolean;
  /** An alert when a want-to-read book is back on the shelf. */
  wishlistAlerts: boolean;
}

// ==========================================
// Want to read, reading history and goals
// ==========================================

/** One book on a reader's private want-to-read list for a library. */
export interface WishlistItemDto {
  bookId: string;
  title: string;
  authorName: string | null;
  categoryName: string | null;
  coverUrl?: string;
  addedAt: string;
  /** Copies on the shelf in this library right now. */
  availableCopies: number;
  /** Copies this library can lend at all (lost, damaged and withdrawn ones left out). */
  totalCopies: number;
  /** The edition a one-tap hold is placed on: one on the shelf if possible. Null with no copies. */
  holdEditionId: string | null;
  /** What the reader already has going on with this book. */
  mine: 'ON_LOAN' | 'ON_HOLD' | null;
}

export interface WishlistSweepResult {
  alertsSent: number;
  /** True when alerts were held back because it's outside 9:00-21:00 library time. */
  quietHours: boolean;
}

export interface ReadingHistoryItemDto {
  loanId: string;
  bookId: string;
  title: string;
  authorName: string | null;
  categoryName: string | null;
  coverUrl?: string;
  libraryName: string;
  checkedOutAt: string;
  returnedAt: string;
}

export interface ReadingGoalDto {
  target: number;
  /** Different books returned this year. */
  finished: number;
}

/** A reader's own reading for one year, across the organization's libraries. Never shown to staff. */
export interface ReadingYearDto {
  year: number;
  currentYear: number;
  /** Years with something to show, newest first; always includes the current one. */
  years: number[];
  /** When off, nothing is listed and books returned meanwhile are left out for good. */
  keepHistory: boolean;
  goal: ReadingGoalDto | null;
  booksFinished: number;
  genres: { name: string; books: number }[];
  /** Newest first. */
  items: ReadingHistoryItemDto[];
}

/** What one due-date reminder run sent. */
export interface DueDateReminderResult {
  dueSoonSent: number;
  overdueSent: number;
  /** True when the run was skipped because it's outside 9:00-21:00 library time. */
  quietHours: boolean;
}

export interface NotificationDto {
  notificationId: string;
  userId: string;
  libraryId?: string | null;
  eventType: string;
  title: string;
  body: string;
  payload: Record<string, any>;
  dedupeKey: string;
  readAt?: string | null;
  createdAt: string;
  deliveries?: NotificationDeliveryDto[];
}

// ==========================================
// 9. AUDIT LOGS & BACKGROUND JOBS
// ==========================================
export interface SystemAuditLogDto {
  auditId: string;
  libraryId?: string | null;
  actorUserId: string;
  actorName?: string;
  action: string;
  entityType: string;
  entityId: string;
  oldValue?: Record<string, any> | null;
  newValue?: Record<string, any> | null;
  traceId?: string | null;
  createdAt: string;
}

export interface JobRunResultDto {
  jobName: string;
  success: boolean;
  executedAt: string;
  durationMs: number;
  metrics: Record<string, any>;
  error?: string;
}

// ==========================================
// 10. REVIEWS, COMMUNITY, COLLECTIONS & BADGES
// ==========================================
export type ReviewStatus = 'PUBLISHED' | 'FLAGGED' | 'HIDDEN';
export type CollectionVisibility = 'PUBLIC' | 'PRIVATE' | 'UNLISTED';
export type CollectionStatus = 'ACTIVE' | 'ARCHIVED';

export interface ReviewDto {
  reviewId: string;
  bookId: string;
  bookTitle?: string;
  userId: string;
  authorName: string;
  rating: number; // 1 - 5
  title: string;
  body: string;
  status: ReviewStatus;
  createdAt: string;
  updatedAt: string;
  upvotesCount: number;
  downvotesCount: number;
  score: number;
  userVote?: 1 | -1 | 0 | null;
  commentsCount: number;
}

export interface CreateReviewRequest {
  bookId: string;
  rating: number;
  title: string;
  body: string;
}

export interface VoteReviewRequest {
  vote: 1 | -1 | 0; // 1 = helpful / upvote, -1 = unhelpful / downvote, 0 = remove vote
}

export interface ReviewCommentDto {
  commentId: string;
  reviewId: string;
  userId: string;
  authorName: string;
  body: string;
  createdAt: string;
}

export interface CreateReviewCommentRequest {
  body: string;
}

export interface ModerateReviewRequest {
  status: ReviewStatus;
  reason?: string;
}

export interface ReviewPolicyConfigDto {
  requireBorrowHistory: boolean;
  minAccountAgeDays: number;
}

export interface ReviewEligibilityDto {
  canReview: boolean;
  reason?: string;
  policy: ReviewPolicyConfigDto;
}

export interface CollectionBookItemDto {
  collectionId: string;
  bookId: string;
  position: number;
  title: string;
  subtitle?: string;
  coverUrl?: string;
  authors: AuthorDto[];
  availableCopies: number;
  totalCopies: number;
}

export interface CollectionDto {
  collectionId: string;
  creatorUserId: string;
  creatorName?: string;
  title: string;
  description?: string | null;
  visibility: CollectionVisibility;
  status: CollectionStatus;
  createdAt: string;
  bookCount: number;
  books?: CollectionBookItemDto[];
}

export interface CreateCollectionRequest {
  title: string;
  description?: string;
  visibility?: CollectionVisibility;
  initialBookIds?: string[];
}

export interface UpdateCollectionRequest {
  title?: string;
  description?: string;
  visibility?: CollectionVisibility;
  status?: CollectionStatus;
}

export interface ReorderCollectionBooksRequest {
  bookIds: string[];
}

export interface BadgeDto {
  badgeId: string;
  code: string;
  name: string;
  description: string;
  criteria?: Record<string, any>;
}

export interface ReaderBadgeDto {
  userId: string;
  badgeId: string;
  code: string;
  name: string;
  description: string;
  earnedAt: string;
}

export interface AwardBadgeRequest {
  userId: string;
  badgeCode: string;
}

export interface SharedCollectionResponse {
  collection: CollectionDto;
  isOwner: boolean;
  accessLevel: 'OWNER' | 'PUBLIC' | 'UNLISTED';
}

export interface SharedReviewResponse {
  review: ReviewDto;
  bookTitle: string;
  accessLevel: 'PUBLIC' | 'AUTHOR_OR_STAFF';
}

// ==========================================
// 14. LIBRARY DIRECTORY & ACCESS REQUESTS
// ==========================================
export type ReaderAccessStatus = 'ACTIVE' | 'PENDING' | 'REJECTED' | 'NONE';

export interface LibraryDirectoryEntryDto {
  libraryId: string;
  organizationId: string;
  organizationName: string;
  name: string;
  slug: string;
  timezone: string;
  status: string;
  membershipStatus: ReaderAccessStatus;
  pendingRequestId?: string;
  createdAt: string;
}

export interface ReaderAccessRequestDto {
  requestId: string;
  libraryId: string;
  libraryName?: string;
  organizationId?: string;
  userId: string;
  applicantName: string;
  applicantEmail: string;
  notes?: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  reviewedByUserId?: string;
  reviewedAt?: string;
  rejectionReason?: string;
  createdAt: string;
}

export interface CreateAccessRequestRequest {
  notes?: string;
}

export interface ReviewAccessRequestRequest {
  reason?: string;
}

export interface UserLibraryMembershipDto {
  libraryId: string;
  libraryName: string;
  librarySlug: string;
  organizationId: string;
  organizationName: string;
  organizationSlug: string;
  role: string;
  /** The name of a role the library made itself, and what it allows */
  customRole: string | null;
  permissions: StaffPermission[];
  status: string;
  joinedAt: string;
}



// ============================================================
// Digital library card
// ============================================================

/** A member's card for one library (cards are per library). */
export interface LibraryCardDto {
  cardNumber: string;
  issuedAt: string;
  libraryId: string;
  libraryName: string;
  holderName: string;
  role: string;
  status: string;
  memberSince: string;
  branding: LibraryBrandingDto;
}

/** What the circulation desk sees after scanning a card. */
export interface LibraryCardLookupDto {
  cardNumber: string;
  userId: string;
  holderName: string;
  email: string | null;
  role: string;
  status: string;
  memberSince: string;
  activeLoans: LoanDto[];
  activeReservations: ReservationDto[];
  wallet: { balance: number; currencyCode: string };
  plan: MemberPlanDto | null;
  outstandingFines: number;
}

// ==========================================
// Error monitoring
// ==========================================

export type ErrorSource = 'API' | 'WEB';

/** One group of identical errors, as listed on the admin page. */
export interface ErrorEventSummaryDto {
  errorId: string;
  source: ErrorSource;
  name: string;
  message: string;
  /** API: route pattern with method ("GET /organizations/:orgId/..."); web: page path with ids replaced. */
  route: string | null;
  libraryId: string | null;
  release: string | null;
  count: number;
  firstSeen: string;
  lastSeen: string;
  resolvedAt: string | null;
}

export interface ErrorEventsResponse {
  items: ErrorEventSummaryDto[];
  /** Without email there is no daily summary */
  emailConfigured: boolean;
}

export interface ErrorEventDetailDto extends ErrorEventSummaryDto {
  stack: string | null;
  statusCode: number | null;
  resolvedByUserId: string | null;
}

/** What the web app sends when it catches a crash. */
export interface ClientErrorReport {
  kind: 'error' | 'unhandledrejection' | 'react';
  name?: string;
  message: string;
  stack?: string;
  /** The page path, e.g. /l/<id>/catalog. */
  path?: string;
  release?: string;
  organizationId?: string;
  libraryId?: string;
}

// ==========================================
// Desk efficiency: batch actions and quick-find
// ==========================================

/** Most copies or fines one batch action accepts. */
export const BATCH_LIMIT = 200;

/** One change applied to every copy in the batch. Set exactly one of the three. */
export interface UpdateCopiesRequest {
  copyIds: string[];
  /** AVAILABLE puts lost, damaged or withdrawn copies back in circulation. */
  status?: CopyStatus.AVAILABLE | CopyStatus.LOST | CopyStatus.WITHDRAWN;
  condition?: CopyCondition;
  /** New home shelf */
  homeLocationId?: string;
  /** Read in the library only, or lent again */
  referenceOnly?: boolean;
  reason?: string;
}

export interface UpdateCopiesResponse {
  updated: number;
  /** Copies that already were as asked */
  unchanged: number;
}

export interface ShelfOptionDto {
  locationId: string;
  code: string;
  name: string;
}

export interface WaiveFinesRequest {
  fineIds: string[];
  reason: string;
}

export interface WaiveFinesResponse {
  waived: number;
  totalWaived: number;
}

export interface QuickFindReaderDto {
  userId: string;
  name: string;
  email: string | null;
  cardNumber: string;
  role: string;
}

export interface QuickFindBookDto {
  bookId: string;
  title: string;
  authorName: string | null;
  isbn: string | null;
}

export interface QuickFindCopyDto {
  copyId: string;
  bookId: string;
  barcode: string;
  bookTitle: string;
  status: CopyStatus;
}

export interface QuickFindResponse {
  copies: QuickFindCopyDto[];
  readers: QuickFindReaderDto[];
  books: QuickFindBookDto[];
}

// ==========================================
// Looking after copies
// ==========================================

export type ReplacementReason = 'DAMAGED' | 'LOST' | 'WORN';
export type ReplacementSource = 'MANUAL' | 'CONDITION_ALERT' | 'RETURN' | 'LOST_LOAN';
export type ReplacementStatus = 'REQUESTED' | 'APPROVED' | 'ORDERED' | 'RECEIVED' | 'CANCELLED';

export interface ReplacementDto {
  replacementId: string;
  copyId: string;
  barcode: string;
  bookId: string;
  bookTitle: string;
  copyStatus: CopyStatus;
  reason: ReplacementReason;
  source: ReplacementSource;
  notes: string | null;
  estimatedCost: number;
  status: ReplacementStatus;
  requestedByName: string | null;
  newBarcode: string | null;
  cancelReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ReplacementListResponse {
  items: ReplacementDto[];
  openCount: number;
  openCost: number;
}

export interface CreateReplacementRequest {
  copyId: string;
  reason: ReplacementReason;
  notes?: string;
  /** Left out: the edition's replacement cost. */
  estimatedCost?: number;
}

export interface CopyHistoryEntryDto {
  entryId: string;
  kind: 'CONDITION' | 'REPAIRED' | 'DISMISSED' | 'REPLACEMENT_REQUESTED' | 'REPLACEMENT_CANCELLED' | 'REPLACED' | 'REPLACES' | 'TRANSFERRED';
  oldCondition: CopyCondition | null;
  newCondition: CopyCondition | null;
  note: string | null;
  actorName: string | null;
  hasPhoto: boolean;
  createdAt: string;
}

/** A copy that got worse at least twice since staff last dealt with it. */
export interface ConditionAlertDto {
  copyId: string;
  barcode: string;
  bookId: string;
  bookTitle: string;
  status: CopyStatus;
  condition: CopyCondition;
  timesWorse: number;
  timesDamaged: number;
  lastWorseAt: string;
}

export interface ResolveConditionAlertRequest {
  decision: 'REPAIRED' | 'DISMISSED' | 'REPLACE';
  /** Condition after a repair */
  condition?: CopyCondition;
  /** Required to dismiss */
  note?: string;
}

export type StocktakeResult = 'FOUND' | 'MISPLACED' | 'WRONG_STATUS' | 'UNKNOWN' | 'MISSING';

export interface StocktakeSummaryDto {
  stocktakeId: string;
  /** Null for the whole branch */
  shelfId: string | null;
  shelfCode: string | null;
  status: 'OPEN' | 'COMPLETED' | 'CANCELLED';
  startedAt: string;
  finishedAt: string | null;
  scanned: number;
}

export interface StocktakeItemDto {
  result: StocktakeResult;
  barcode: string;
  copyId: string | null;
  bookTitle: string | null;
  copyStatus: CopyStatus | null;
  /** Where it belongs */
  homeShelf: string | null;
  /** Where it was scanned */
  scannedShelf: string | null;
}

export interface StocktakeDto extends StocktakeSummaryDto {
  counts: Record<StocktakeResult, number>;
  /** Everything except copies found where they belong. Shortened while open (see truncated). */
  items: StocktakeItemDto[];
  truncated: boolean;
  markedLost: number;
  moved: number;
}

export interface CompleteStocktakeRequest {
  /** Mark copies that weren't found as lost */
  markMissingLost: boolean;
  /** Make the shelf a misplaced copy was found on its home shelf */
  moveMisplaced: boolean;
}

export type WeedingReason = 'UNUSED' | 'DAMAGED' | 'SURPLUS';

export interface WeedingCandidateDto {
  copyId: string;
  bookId: string;
  barcode: string;
  bookTitle: string;
  shelfCode: string | null;
  condition: CopyCondition;
  status: CopyStatus;
  addedAt: string;
  lastLoanAt: string | null;
  totalLoans: number;
  reasons: WeedingReason[];
}

// ==========================================
// Flexible fines
// ==========================================

export interface FineRulesDto {
  /** Days overdue before the first fine */
  gracePeriodDays: number;
  /** Most one loan can be fined for being late; null for no limit */
  maxPerLoan: number | null;
  /** Late fines never go over what the book costs to replace */
  capAtReplacementCost: boolean;
  /** Daily rates that differ from the branch's normal one, by format */
  formatRates: { format: string; dailyRate: number }[];
  /** What books borrowed on a plan are charged, in percent of the usual rate; 0 for no late fines */
  planRates: { planId: string; percent: number }[];
}

export interface FineRulesResponse extends FineRulesDto {
  /** Formats in the catalog, to choose from */
  formats: string[];
  /** Plans to choose from: open ones, and closed ones someone still has */
  plans: { planId: string; name: string }[];
}

export interface FineEventDto {
  eventId: string;
  kind: 'AMNESTY' | 'READ_AWAY';
  name: string;
  /** Library-local days, YYYY-MM-DD, both included */
  startsOn: string;
  endsOn: string;
  /** Amnesty: how much of each reader's existing fines is waived when it starts */
  waiveUpTo: number | null;
  /** Read away: taken off per book returned, up to maxPerReader in all */
  amountPerBook: number | null;
  maxPerReader: number | null;
  status: 'UPCOMING' | 'ACTIVE' | 'ENDED' | 'CANCELLED';
}

export type CreateFineEventRequest = Pick<FineEventDto, 'kind' | 'name' | 'startsOn' | 'endsOn'> & {
  waiveUpTo?: number;
  amountPerBook?: number;
  maxPerReader?: number;
};

export type WaiverRequestStatus = 'PENDING' | 'APPROVED' | 'PARTLY_APPROVED' | 'REJECTED';

export interface WaiverRequestDto {
  requestId: string;
  readerUserId: string;
  readerName: string | null;
  message: string;
  status: WaiverRequestStatus;
  fineIds: string[];
  bookTitles: string[];
  /** Still owed on these fines now */
  outstanding: number;
  amountWaived: number | null;
  decisionNote: string | null;
  createdAt: string;
  decidedAt: string | null;
}

export interface DecideWaiverRequest {
  decision: 'APPROVE' | 'PARTLY_APPROVE' | 'REJECT';
  /** For PARTLY_APPROVE */
  amount?: number;
  /** Required to reject; the reader sees it */
  note?: string;
}

// ==========================================
// Saved searches and scheduled reports
// ==========================================

/** A reader's saved search. At least one of the three is set; a book has to match all that are. */
export interface SavedSearchCriteria {
  /** Part of a title, author name or ISBN */
  keywords: string | null;
  author: string | null;
  genre: string | null;
}

export interface SavedSearchDto extends SavedSearchCriteria {
  searchId: string;
  /** Tell the reader when a new book matches */
  alertsOn: boolean;
  createdAt: string;
}

export interface SavedSearchesResponse {
  items: SavedSearchDto[];
  /** Most a reader can save in one library */
  limit: number;
  /** Genres in use in the catalog, to choose from */
  genres: string[];
}

export type ReportKind = 'loans' | 'fines' | 'inventory' | 'members' | 'weeding' | 'replacements';
/** Daily; every Monday; or on the 1st of the month. */
export type ReportFrequency = 'DAILY' | 'WEEKLY' | 'MONTHLY';

/** Someone on the library's staff, who may be sent its reports. */
export interface ReportRecipientDto {
  userId: string;
  name: string;
  email: string;
}

export interface ReportScheduleDto {
  scheduleId: string;
  kind: ReportKind;
  frequency: ReportFrequency;
  /** Only those who are still staff; anyone who has left gets nothing. */
  recipients: ReportRecipientDto[];
  active: boolean;
  /** Date (YYYY-MM-DD) in the library's time zone */
  nextRunOn: string;
  lastSentAt: string | null;
  lastError: string | null;
}

export interface ReportSchedulesResponse {
  items: ReportScheduleDto[];
  staff: ReportRecipientDto[];
  /** False when this server has no email set up, so nothing can be sent. */
  emailConfigured: boolean;
}

export interface CreateReportScheduleRequest {
  kind: ReportKind;
  frequency: ReportFrequency;
  recipientUserIds: string[];
}

// ==========================================
// Purchase suggestions, branch transfers and the self-checkout kiosk
// ==========================================

/** OPEN: waiting for staff. ORDERED: approved. RECEIVED: a copy is in the library. */
export type SuggestionStatus = 'OPEN' | 'ORDERED' | 'RECEIVED' | 'DECLINED';

export interface PurchaseSuggestionDto {
  suggestionId: string;
  title: string;
  author: string | null;
  isbn: string | null;
  /** Why the reader wants it. Only staff and the reader who wrote it see this. */
  reason: string | null;
  status: SuggestionStatus;
  votes: number;
  /** The caller is one of the voters. Suggesting a book counts as a vote. */
  voted: boolean;
  /** Staff only */
  suggestedByName: string | null;
  decisionNote: string | null;
  bookId: string | null;
  createdAt: string;
  decidedAt: string | null;
}

export interface CreateSuggestionRequest {
  /** Needed unless the ISBN can be looked up */
  title?: string;
  author?: string;
  isbn?: string;
  reason?: string;
}

export interface CreateSuggestionResponse {
  suggestion: PurchaseSuggestionDto;
  /** Someone had suggested it already, so this added a vote instead. */
  alreadySuggested: boolean;
}

export interface DecideSuggestionRequest {
  decision: 'APPROVE' | 'DECLINE';
  /** Required to decline; the readers who asked see it */
  note?: string;
}

export type TransferStatus = 'REQUESTED' | 'IN_TRANSIT' | 'RECEIVED' | 'CANCELLED';

export interface TransferDto {
  transferId: string;
  /** IN: coming to the library that asked for this list. */
  direction: 'IN' | 'OUT';
  status: TransferStatus;
  /** The library at the other end */
  branchId: string;
  branchName: string;
  bookId: string;
  bookTitle: string;
  editionLabel: string;
  /** Set once a copy has been picked and sent */
  barcode: string | null;
  /** The hold it was asked for */
  reservationId: string | null;
  note: string | null;
  cancelReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TransferBranchDto {
  libraryId: string;
  name: string;
}

export interface TransfersResponse {
  items: TransferDto[];
  /** The organization's other libraries */
  branches: TransferBranchDto[];
}

/** Copies on the shelf at another branch that nobody has asked for yet. */
export interface BranchAvailabilityDto {
  libraryId: string;
  libraryName: string;
  editionId: string;
  editionLabel: string;
  available: number;
}

export interface RequestTransferRequest {
  editionId: string;
  fromLibraryId: string;
  reservationId?: string;
  note?: string;
}

export interface SendCopyRequest {
  barcode: string;
  toLibraryId: string;
  note?: string;
}

export interface ReceiveTransferRequest {
  shelfId: string;
  /** A new barcode, when a copy here already has the old one */
  barcode?: string;
}

export interface ReceiveTransferResponse {
  transfer: TransferDto;
  barcode: string;
  shelfCode: string;
  /** Set aside for the first reader waiting, instead of going on the shelf */
  onHold: boolean;
}

export interface KioskDto {
  kioskId: string;
  startedByName: string | null;
  startedAt: string;
  lastUsedAt: string | null;
}

/** What a kiosk may know about the library it is locked to. */
export interface KioskSessionDto {
  libraryName: string;
  timezone: string;
  branding: LibraryBrandingDto;
}

export interface KioskReaderDto {
  firstName: string;
  loansOut: number;
  loanLimit: number;
  /** Why this reader can't borrow here, or null if they can */
  blocked: string | null;
}

export interface KioskCheckoutDto {
  title: string;
  barcode: string;
  dueAt: string;
}

export interface DeskTodayItem {
  id: string;
  title: string;
  readerName: string | null;
  /** When it is due, when it must be collected by, or when they asked to join */
  at: string | null;
}

export interface DeskTodayList {
  count: number;
  /** The first few, most urgent first */
  items: DeskTodayItem[];
}

/** What needs doing at the desk today, by the library's own calendar. */
export interface DeskTodayDto {
  dueToday: DeskTodayList;
  readyForPickup: DeskTodayList;
  overdue: DeskTodayList;
  newMembers: DeskTodayList;
}

export type TimelineKind =
  | 'BORROWED'
  | 'RETURNED'
  | 'HOLD_PLACED'
  | 'HOLD_COLLECTED'
  | 'HOLD_CANCELLED'
  | 'FINE'
  | 'PAYMENT'
  | 'NOTE';

export interface TimelineEntryDto {
  /** The loan, hold, fine, payment or note it is about */
  id: string;
  kind: TimelineKind;
  at: string;
  /** Book title, or the note itself */
  text: string;
  /** Barcode, kind of fine or payment, or who wrote the note */
  detail: string | null;
  /** Money: positive when it went to the reader's wallet */
  amount: number | null;
  /** Only for notes: whether the person looking may delete it */
  canDelete: boolean;
}

export interface ReaderTimelineDto {
  readerName: string;
  currencyCode: string;
  items: TimelineEntryDto[];
  hasMore: boolean;
}

export type NoticeKind = 'CLOSURE' | 'HOLIDAY' | 'NEW_ARRIVALS' | 'GENERAL';

export interface SaveNoticeRequest {
  kind: NoticeKind;
  title: string;
  body?: string;
  /** Library dates, YYYY-MM-DD; both days are included */
  startsOn: string;
  endsOn: string;
  /** For every branch; owners and admins only */
  wholeOrganization: boolean;
  /** Also put it in every member's notifications, once, on its first day */
  notify: boolean;
}

export interface NoticeDto extends SaveNoticeRequest {
  noticeId: string;
  body: string;
  /** When members were notified; it won't happen again */
  notifiedAt: string | null;
  updatedAt: string;
}

export interface MemberImportRow {
  name: string;
  email: string;
  /** The number on the card they already have; left out: a new one */
  cardNumber?: string;
}

export interface MemberImportRequest {
  rows: MemberImportRow[];
  /** Also email each person their link, if the server can send email */
  sendEmails: boolean;
}

export interface MemberImportRowResult {
  /** Counted from 1, as sent */
  row: number;
  /**
   * added: a member now. invited: already has an account elsewhere, so they must accept first.
   * already_member: nothing changed. error: nothing saved, see message.
   */
  status: 'added' | 'invited' | 'already_member' | 'error';
  message?: string;
  cardNumber?: string;
  /** For the person's own link; shown this once */
  token?: string;
}

export interface MemberImportResponse {
  results: MemberImportRowResult[];
  /** Whether the links are being emailed */
  emailing: boolean;
}

/** Someone a library made an account for, who hasn't chosen a password yet. */
export interface WaitingMemberDto {
  userId: string;
  name: string;
  email: string;
  cardNumber: string;
  addedAt: string;
}

export interface FirstSignInInfo {
  name: string;
  email: string;
}

export interface SavePlanRequest {
  name: string;
  maxLoans: number;
  maxHolds: number;
  loanDays: number;
  /** For each period, in the library's currency; 0 is free */
  fee: number;
  /** null never runs out */
  validMonths: number | null;
}

export interface MembershipPlanDto extends SavePlanRequest {
  planId: string;
  /** Closed plans stay with the members who have them, but can't be chosen or renewed */
  active: boolean;
  /** How many members have it now */
  members: number;
  /** What it charges for late books, in percent of the usual fine */
  lateFinePercent: number;
}

export interface MemberPlanDto {
  planId: string;
  name: string;
  /** null never runs out */
  expiresAt: string | null;
  /** Past its last day: no new loans or holds until it is renewed */
  ended: boolean;
}

export interface MyPlanDto {
  current: MemberPlanDto | null;
  /** Whether the current plan can be renewed now */
  canRenew: boolean;
  /** Plans open to choose from */
  plans: MembershipPlanDto[];
  walletBalance: number;
  currencyCode: string;
}

/** How a library shows itself in the header, on cards, labels and receipts. */
export interface LibraryBrandingDto {
  /** null: the library's own name */
  displayName: string | null;
  /** #rrggbb, dark enough for white text; null: the app's colour */
  accent: string | null;
  /** A PNG as a data URL */
  logo: string | null;
}

/** WCAG AA for normal text */
export const MIN_CONTRAST = 4.5;
/** Largest logo, in characters of its data URL */
export const MAX_LOGO_LENGTH = 64_000;

/** How well white text reads on a #rrggbb colour: 1 (not at all) to 21. */
export function contrastWithWhite(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const part = parseInt(hex.slice(i, i + 2), 16) / 255;
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  });
  return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05);
}

export interface SaveFoundItemRequest {
  /** Readers see this, so it leaves out what only the owner would know */
  description: string;
  foundWhere: string;
  /** YYYY-MM-DD */
  foundOn: string;
  /** For staff, to check a claim against */
  privateNote: string;
}

export type FoundClaimStatus = 'OPEN' | 'ACCEPTED' | 'DECLINED';

/** What a reader sees of something found in the library. */
export interface FoundItemDto {
  itemId: string;
  description: string;
  foundWhere: string;
  foundOn: string;
  myClaim: FoundClaimStatus | null;
}

export interface StaffFoundItemDto extends SaveFoundItemRequest {
  itemId: string;
  status: 'FOUND' | 'RETURNED' | 'DISPOSED';
  closedAt: string | null;
  claims: { userId: string; name: string; message: string; status: FoundClaimStatus; at: string }[];
}

export interface SendFeedbackRequest {
  body: string;
  /** Nothing about the sender is kept, so nobody can answer */
  anonymous: boolean;
}

export interface FeedbackDto {
  feedbackId: string;
  body: string;
  done: boolean;
  reply: string | null;
  sentAt: string;
}

export interface StaffFeedbackDto extends FeedbackDto {
  /** null: sent anonymously */
  senderName: string | null;
  canReply: boolean;
}

/**
 * What a library's own role can allow. Owners, admins and librarians don't need these:
 * what they may do doesn't change with custom roles.
 */
export const STAFF_PERMISSIONS = ['CHECK_IN', 'CHECKOUT', 'CATALOG', 'FINES', 'REPORTS', 'MEMBERS'] as const;
export type StaffPermission = (typeof STAFF_PERMISSIONS)[number];

export interface SaveRoleRequest {
  name: string;
  permissions: StaffPermission[];
}

/** A role a library made itself, such as "Volunteer". Whoever has it is a reader who may also do these things. */
export interface CustomRoleDto extends SaveRoleRequest {
  roleId: string;
  members: { userId: string; name: string }[];
}

// ==========================================
// Community: events, challenges, profiles, families
// ==========================================

/** Who something is meant for. null: everyone, or nobody said. */
export const AUDIENCES = ['CHILDREN', 'TEEN', 'ADULT'] as const;
export type Audience = (typeof AUDIENCES)[number];

export const EVENT_KINDS = ['STORY_TIME', 'AUTHOR_TALK', 'WORKSHOP', 'BOOK_CLUB', 'OTHER'] as const;
export type EventKind = (typeof EVENT_KINDS)[number];
export type EventRepeat = 'WEEKLY' | 'FORTNIGHTLY' | 'MONTHLY';
/** Most sessions one repeating event is made with */
export const MAX_EVENT_SESSIONS = 52;

export interface SaveEventRequest {
  kind: EventKind;
  title: string;
  description: string;
  place: string;
  /** The library's own date (YYYY-MM-DD) and times (HH:MM) */
  date: string;
  startTime: string;
  endTime: string;
  capacity: number | null;
  audience: Audience | null;
  /** The book a club is reading */
  bookId: string | null;
}

export interface CreateEventRequest extends SaveEventRequest {
  repeat: EventRepeat | null;
  /** How many sessions in all, with `repeat` */
  sessions?: number;
}

export interface UpdateEventRequest extends SaveEventRequest {
  /** Everything but the date also goes for the later sessions */
  laterToo: boolean;
}

export type EventSignupStatus = 'GOING' | 'WAITLISTED';

/** `laterToo`: every later session of the same series as well */
export interface EventSignupRequest {
  userId: string;
  laterToo: boolean;
}

/** The caller, or a child of theirs, on an event's list. */
export interface MyEventSignup {
  userId: string;
  name: string;
  status: EventSignupStatus;
  /** 1 is next in line */
  waitingPosition: number | null;
}

export interface LibraryEventDto {
  eventId: string;
  seriesId: string | null;
  kind: EventKind;
  title: string;
  description: string;
  place: string;
  startsAt: string;
  endsAt: string;
  capacity: number | null;
  audience: Audience | null;
  cancelled: boolean;
  going: number;
  waiting: number;
  book: { bookId: string; title: string } | null;
  mine: MyEventSignup[];
}

export interface EventsDto {
  events: LibraryEventDto[];
  /** Who the caller may sign up: themselves first, then their children */
  people: { userId: string; name: string }[];
}

export interface EventAttendeeDto {
  userId: string;
  name: string;
  status: EventSignupStatus;
  attendedAt: string | null;
}

export interface EventCheckInDto {
  name: string;
  /** They hadn't signed up, or were still on the waitlist */
  walkIn: boolean;
}

export interface SaveChallengeRequest {
  title: string;
  description: string;
  targetBooks: number;
  startsOn: string;
  endsOn: string;
  categoryId: string | null;
  audience: Audience | null;
  leaderboard: boolean;
}

export interface ChallengeProgress {
  userId: string;
  name: string;
  books: number;
  completedAt: string | null;
}

export interface ChallengeDto extends SaveChallengeRequest {
  challengeId: string;
  categoryName: string | null;
  finishers: number;
  /** The caller first, then their children */
  progress: ChallengeProgress[];
  /** Whether the caller's own name is on the leaderboard */
  showMyName: boolean;
  /** Only readers who chose to be on it; null when there is none */
  leaders: { name: string; books: number }[] | null;
}

export interface ChallengesDto {
  /** Library-local, YYYY-MM-DD */
  today: string;
  challenges: ChallengeDto[];
  categories: CategoryDto[];
  /** Off: returned books don't count */
  keepHistory: boolean;
  /** False for a child with a parent's account */
  mayShowName: boolean;
}

export interface SaveMyProfileRequest {
  visible: boolean;
  showShelf: boolean;
  about: string;
}

export interface MyProfileDto extends SaveMyProfileRequest {
  userId: string;
  name: string;
  /** False for a child with a parent's account */
  allowed: boolean;
  keepHistory: boolean;
  followers: number;
  following: ReaderSummaryDto[];
}

export interface ReaderSummaryDto {
  userId: string;
  name: string;
  about: string;
  following: boolean;
}

export interface ReaderReviewDto {
  reviewId: string;
  bookId: string;
  bookTitle: string;
  coverUrl: string | null;
  rating: number;
  title: string;
  body: string;
  writtenAt: string;
}

export interface ShelfBookDto {
  bookId: string;
  title: string;
  coverUrl: string | null;
}

export interface ReaderProfileDto extends ReaderSummaryDto {
  followers: number;
  reviews: ReaderReviewDto[];
  /** null: they don't show it */
  shelf: ShelfBookDto[] | null;
  badges: string[];
}

export type FeedItemDto = { userId: string; name: string; at: string } & (
  | { kind: 'REVIEW'; review: ReaderReviewDto }
  | { kind: 'FINISHED'; book: ShelfBookDto }
);

export const MAX_CHILDREN = 8;

export interface ChildLimits {
  /** null: the library's own limit */
  maxLoans: number | null;
  /** Only books for children */
  childrenOnly: boolean;
}

export interface AddChildRequest extends ChildLimits {
  name: string;
  dateOfBirth: string;
  /** The parent or guardian agrees on the child's behalf */
  consent: boolean;
}

export interface FamilyChildDto extends ChildLimits {
  userId: string;
  name: string;
  /** False: only the parent can manage this card */
  ownSignIn: boolean;
  adultOn: string;
  /** 18 or older: the parent no longer sees or manages anything */
  adult: boolean;
  /** null: no card at this library */
  card: LibraryCardDto | null;
  loans: LoanDto[];
  holds: ReservationDto[];
  fines: FineDto[];
}

export interface FamilyDto {
  /** False for a child, who can't have children's cards */
  allowed: boolean;
  /** Who looks after the caller's own card */
  guardianName: string | null;
  children: FamilyChildDto[];
  wallet: { balance: number; currencyCode: string };
}

export interface LinkGuardianRequest {
  /** The parent's library card at this library */
  guardianCardNumber: string;
  dateOfBirth: string;
  consent: boolean;
}

/** For staff, about one member. */
export interface MemberFamilyDto {
  /** They have no email or sign-in of their own yet */
  managed: boolean;
  guardian: { userId: string; name: string; adultOn: string } | null;
  children: { userId: string; name: string }[];
}

// ==========================================
// More lending and engagement
// ==========================================

export type ReferenceReason = 'SHORT' | 'QUICK' | 'WORN' | 'DEMAND';
/** What each reason adds to a copy's score */
export const REFERENCE_WEIGHTS: Record<ReferenceReason, number> = { SHORT: 40, DEMAND: 40, QUICK: 30, WORN: 30 };

/** When a copy is suggested for reading in the library only */
export interface ReferenceRules {
  /** Fewer pages than this count as short; comics and magazines always do */
  shortPages: number;
  /** Usually back within this many days */
  quickDays: number;
  /** Came back worse, or got lost, this often */
  wornTimes: number;
  /** Readers waiting for the only copy */
  queueLength: number;
  minScore: number;
}

export interface ReferenceSuggestionDto {
  copyId: string;
  bookId: string;
  barcode: string;
  bookTitle: string;
  shelfCode: string | null;
  score: number;
  reasons: ReferenceReason[];
}

export interface ReferenceSuggestionsDto {
  rules: ReferenceRules;
  items: ReferenceSuggestionDto[];
}

export interface ShelfPageDto {
  shelfId: string;
  code: string;
  name: string;
  floorName: string;
  books: {
    bookId: string;
    title: string;
    authorName: string | null;
    coverUrl: string | null;
    available: number;
    onLoan: number;
    /** Of the available ones, to be read here */
    referenceOnly: number;
    /** From readers' reviews; null without any */
    rating: number | null;
    reviewCount: number;
  }[];
}

export type PeriodicalKind = 'MAGAZINE' | 'NEWSPAPER';
export const PERIODICAL_FREQUENCIES = ['DAILY', 'WEEKLY', 'FORTNIGHTLY', 'MONTHLY', 'QUARTERLY'] as const;
export type PeriodicalFrequency = (typeof PERIODICAL_FREQUENCIES)[number];

export interface SavePeriodicalRequest {
  title: string;
  kind: PeriodicalKind;
  publisher: string;
  frequency: PeriodicalFrequency;
  /** The next issue is expected on this day (YYYY-MM-DD) */
  nextDueOn: string;
  /** Issues are read here and not lent */
  libraryOnly: boolean;
  /** null keeps every issue */
  archiveAfterMonths: number | null;
  shelfId: string;
}

export interface PeriodicalDto extends SavePeriodicalRequest {
  periodicalId: string;
  bookId: string;
  shelfCode: string;
  /** The next issue should have been here by now */
  late: boolean;
  missing: { issueId: string; label: string; dueOn: string }[];
  received: number;
  lastReceivedAt: string | null;
}

export interface CheckInIssueRequest {
  /** An issue that was marked missing; without it, the next expected one */
  issueId?: string;
  /** Shown to readers, such as "March 2027" or "No. 12" */
  label: string;
  copies: number;
}

export type BookNoteKind = 'QUOTE' | 'NOTE';
export interface SaveBookNoteRequest {
  kind: BookNoteKind;
  body: string;
  page: string;
}
export interface BookNoteDto extends SaveBookNoteRequest {
  noteId: string;
  bookId: string;
  bookTitle: string;
  authorName: string | null;
  updatedAt: string;
}

export type DonationStatus = 'OFFERED' | 'ACCEPTED' | 'DECLINED' | 'RECEIVED';
export interface OfferDonationRequest {
  isbn?: string;
  title?: string;
  author?: string;
  condition: CopyCondition;
  message: string;
  /** Their name may be shown on the book's page */
  showName: boolean;
}
export interface DonationDto {
  donationId: string;
  isbn: string | null;
  title: string;
  author: string | null;
  condition: CopyCondition;
  message: string;
  showName: boolean;
  status: DonationStatus;
  staffNote: string;
  bookId: string | null;
  createdAt: string;
  /** For staff */
  donorName?: string;
  /** For staff: copies this library already has */
  alreadyHere?: number;
}

export interface SaveShiftRequest {
  title: string;
  notes: string;
  /** The library's own date and times */
  date: string;
  startTime: string;
  endTime: string;
  places: number;
}
export type ShiftSignupStatus = 'ASKED' | 'APPROVED' | 'DECLINED';
export interface ShiftPersonDto {
  userId: string;
  name: string;
  status: ShiftSignupStatus;
  attended: boolean | null;
}
export interface ShiftDto {
  shiftId: string;
  title: string;
  notes: string;
  startsAt: string;
  endsAt: string;
  places: number;
  approved: number;
  cancelled: boolean;
  mine: ShiftSignupStatus | null;
  /** For staff only */
  people?: ShiftPersonDto[];
}
export interface VolunteerHoursDto {
  userId: string;
  name: string;
  shifts: number;
  hours: number;
  from: string;
  to: string;
}
export interface ShiftsDto {
  shifts: ShiftDto[];
  /** The caller's own, once they have worked a shift */
  myHours: VolunteerHoursDto | null;
}

export interface SeatRoom {
  roomId: string;
  name: string;
  seats: number;
}
export interface SeatSettings {
  enabled: boolean;
  rooms: SeatRoom[];
}
export interface SeatsDto {
  enabled: boolean;
  /** False once the library has closed for the day */
  open: boolean;
  rooms: (SeatRoom & { taken: number })[];
}

export interface OverdueBroadcastDto {
  /** Readers with an overdue book now */
  recipients: number;
  books: number;
  sentToday: boolean;
  recent: { sentAt: string; sentByName: string; recipients: number; message: string }[];
}

export interface BlindDateDto {
  blindDateId: string;
  number: number;
  teaser: string;
  genre: string;
}
/** For staff, who know which book it is */
export interface StaffBlindDateDto extends BlindDateDto {
  barcode: string;
  bookTitle: string;
  /** On the shelf now, so readers see it */
  shown: boolean;
}

export interface YearReviewDto {
  year: number;
  /** Years there is one for, newest first */
  years: number[];
  books: number;
  topGenres: { name: string; books: number }[];
  topAuthors: { name: string; books: number }[];
  longest: { bookId: string; title: string; pages: number } | null;
  favourite: { bookId: string; title: string; rating: number } | null;
  busiestMonth: { month: number; books: number } | null;
}

// ==========================================
// Insight, preferences and receipts
// ==========================================

export interface TrendsDto {
  /** Counted at most once an hour */
  countedAt: string;
  /** The last twelve, oldest first; "2026-12" */
  months: { month: string; loans: number; /** Median days from placing a hold to it being ready */ holdDays: number | null }[];
  /** Checkouts and returns in the last 90 days; weekday 0 is Sunday. Quiet hours are left out. */
  busiest: { weekday: number; hour: number; count: number }[];
  /** Loans in the last twelve months */
  genres: { name: string; loans: number }[];
  /** Of fines charged in the last twelve months */
  fines: { charged: number; collected: number; waived: number };
  holds: { ready: number; medianDays: number | null };
}

export type ThemeMode = 'light' | 'dark' | 'system';
export const SHORTCUT_ACTIONS = ['checkout', 'return', 'search', 'help'] as const;
export type ShortcutAction = (typeof SHORTCUT_ACTIONS)[number];
/** null: turned off; missing: as it comes */
export type ShortcutKeys = Partial<Record<ShortcutAction, string | null>>;
export type TourName = 'staff' | 'reader';

/** A person's own, on every device. What was never set is missing. */
export interface UserPreferences {
  theme?: ThemeMode;
  shortcuts?: ShortcutKeys;
  hideTips?: boolean;
  /** Owners and admins: a daily email when there are new errors. On unless turned off. */
  errorSummary?: boolean;
  toursDone?: TourName[];
}

export type ReceiptPrinting = 'AUTO' | 'ASK' | 'NEVER';
export type ReceiptPaper = 'A4' | 'THERMAL_80';
export interface DeskOptionsDto {
  receipts: ReceiptPrinting;
  paper: ReceiptPaper;
  showLogo: boolean;
  footer: string;
  /** Show new staff and readers around */
  tour: boolean;
}
