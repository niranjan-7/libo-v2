import {
  Controller,
  Get,
  Post,
  Put,
  Body,
  Param,
  Query,
  UseGuards,
  HttpCode,
  HttpStatus,
  ForbiddenException,
  ParseUUIDPipe,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  BookWorkDto,
  CatalogFacetsDto,
  CatalogSuggestionDto,
  BookCopyDto,
  CatalogSearchResponse,
  FloorPlanResponse,
  RackDetailResponse,
  InventoryStatsResponse,
  OrgRole,
  BookLookupResult,
  CatalogImportResponse,
  CoverRefreshResponse,
  AlsoBorrowedBookDto,
  ShelfOptionDto,
  ShelfPageDto,
  UpdateCopiesResponse,
} from '@library/contracts';
import { CatalogService } from './catalog.service';
import { CatalogImportService } from './catalog-import.service';
import { AlsoBorrowedService } from './also-borrowed.service';
import { BookAudienceService } from './book-audience.service';
import { CatalogDiscoveryService } from './catalog-discovery.service';
import { CopyBatchService } from './copy-batch.service';
import { isDemoSeedEnabled } from '../../config/env.validation';
import {
  BookAudienceDto,
  BookLookupDto,
  CatalogImportDto,
  CatalogQueryDto,
  CatalogSuggestDto,
  CreateBookCopyDto,
  InventoryQueryDto,
  UpdateCopiesDto,
} from './dto/catalog.dto';
import { AuthenticatedUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { OrgRoleGuard } from '../../common/guards/org-role.guard';
import { LibraryAccessGuard } from '../../common/guards/library-access.guard';
import { RequireOrgRole } from '../../common/decorators/require-org-role.decorator';
import { RequireLibraryStaff } from '../../common/decorators/require-library-staff.decorator';

@Controller('organizations/:orgId/libraries/:libraryId')
@UseGuards(JwtAuthGuard, OrgRoleGuard, LibraryAccessGuard)
export class CatalogController {
  constructor(
    private readonly catalogService: CatalogService,
    private readonly catalogImportService: CatalogImportService,
    private readonly alsoBorrowedService: AlsoBorrowedService,
    private readonly copyBatchService: CopyBatchService,
    private readonly bookAudienceService: BookAudienceService,
    private readonly discoveryService: CatalogDiscoveryService,
    private readonly configService: ConfigService,
  ) {}

  /**
   * Book details for up to 50 ISBNs from Open Library, to fill in an import before it is saved.
   * Declared before catalog/:bookId so "lookup" is not read as a book id.
   */
  @Post('catalog/lookup')
  @HttpCode(HttpStatus.OK)
  @RequireLibraryStaff('CATALOG')
  async lookupIsbns(@Param('orgId') orgId: string, @Body() dto: BookLookupDto): Promise<BookLookupResult[]> {
    return this.catalogImportService.lookupIsbns(orgId, dto.isbns);
  }

  /**
   * Adds up to 500 books with their copies. Each row succeeds or fails on its own;
   * a row whose ISBN is already in the catalog only adds copies.
   */
  @Post('catalog/import')
  @HttpCode(HttpStatus.OK)
  @RequireLibraryStaff('CATALOG')
  async importBooks(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CatalogImportDto,
  ): Promise<CatalogImportResponse> {
    return this.catalogImportService.importBooks(orgId, libraryId, user.userId, dto);
  }

  /** Looks for covers of up to 20 of this library's books that have none yet. */
  @Post('catalog/covers/refresh')
  @HttpCode(HttpStatus.OK)
  @RequireLibraryStaff('CATALOG')
  async refreshCovers(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
  ): Promise<CoverRefreshResponse> {
    return this.catalogImportService.refreshCovers(orgId, libraryId);
  }

  /**
   * Search and filter the library catalog
   */
  @Get('catalog')
  async searchCatalog(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
    @Query() query: CatalogQueryDto,
  ): Promise<CatalogSearchResponse> {
    return this.catalogService.searchCatalog(orgId, libraryId, query);
  }

  /** Declared, with suggestions, before catalog/:bookId so neither is read as a book id. */
  @Get('catalog/facets')
  async getFacets(@Param('orgId') orgId: string): Promise<CatalogFacetsDto> {
    return this.discoveryService.facets(orgId);
  }

  /** Opened by scanning a shelf's label */
  @Get('shelves/:shelfId')
  async getShelf(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
    @Param('shelfId', new ParseUUIDPipe()) shelfId: string,
  ): Promise<ShelfPageDto> {
    return this.discoveryService.shelf(orgId, libraryId, shelfId);
  }

  @Get('catalog/suggestions')
  async suggest(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
    @Query() { q }: CatalogSuggestDto,
  ): Promise<CatalogSuggestionDto[]> {
    return this.discoveryService.suggest(orgId, libraryId, q);
  }

  /**
   * Get work details, published editions, and physical copy inventory in this library
   */
  @Get('catalog/:bookId')
  async getBookDetails(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
    @Param('bookId') bookId: string,
  ): Promise<BookWorkDto> {
    return this.catalogService.getBookDetails(orgId, libraryId, bookId);
  }

  @Put('catalog/:bookId/audience')
  @RequireLibraryStaff('CATALOG')
  async setAudience(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
    @Param('bookId', new ParseUUIDPipe()) bookId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: BookAudienceDto,
  ): Promise<BookWorkDto> {
    await this.bookAudienceService.set(orgId, libraryId, user.userId, bookId, dto.audience);
    return this.catalogService.getBookDetails(orgId, libraryId, bookId);
  }

  /**
   * "Readers also borrowed": up to 6 other books borrowed by the same readers in
   * this library, leaving out books the viewer has borrowed. Open to every member.
   */
  @Get('catalog/:bookId/also-borrowed')
  async getAlsoBorrowed(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
    @Param('bookId', new ParseUUIDPipe()) bookId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<{ items: AlsoBorrowedBookDto[] }> {
    return { items: await this.alsoBorrowedService.getAlsoBorrowed(orgId, libraryId, bookId, user.userId) };
  }

  /**
   * Copy inventory lookup with condition/status filters and KPI summary
   */
  @Get('inventory')
  async getInventory(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
    @Query() query: InventoryQueryDto,
  ): Promise<{ items: BookCopyDto[]; stats: InventoryStatsResponse; total: number }> {
    return this.catalogService.getInventory(orgId, libraryId, query);
  }

  /**
   * Register a new physical copy into the library's physical inventory
   */
  @Post('inventory')
  @RequireLibraryStaff('CATALOG')
  async createCopy(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
    @Body() dto: CreateBookCopyDto,
  ): Promise<BookCopyDto> {
    return this.catalogService.createCopy(orgId, libraryId, dto);
  }

  /** Marks up to 200 copies lost, withdrawn or back in circulation, changes their condition, or moves them. */
  @Post('inventory/batch')
  @RequireLibraryStaff('CATALOG')
  @HttpCode(HttpStatus.OK)
  async updateCopies(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateCopiesDto,
  ): Promise<UpdateCopiesResponse> {
    return this.copyBatchService.updateCopies(orgId, libraryId, user.userId, dto);
  }

  /** Every shelf in the library, for choosing where copies go */
  @Get('locations/shelves')
  @RequireLibraryStaff('CATALOG')
  async getShelves(@Param('orgId') orgId: string, @Param('libraryId') libraryId: string): Promise<ShelfOptionDto[]> {
    return this.copyBatchService.getShelves(orgId, libraryId);
  }

  /**
   * Floor plan visual map with spatial fixtures linked to logical racks
   */
  @Get('floor-plan')
  async getFloorPlan(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
    @Query('floor') floorNumber?: string,
  ): Promise<FloorPlanResponse> {
    const floor = floorNumber ? parseInt(floorNumber, 10) : 1;
    return this.catalogService.getFloorPlan(orgId, libraryId, floor);
  }

  /**
   * Shelf-by-shelf copy inspection for a specific rack fixture
   */
  @Get('locations/racks/:rackCode/shelves')
  async getRackShelves(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
    @Param('rackCode') rackCode: string,
  ): Promise<RackDetailResponse> {
    return this.catalogService.getRackShelves(orgId, libraryId, rackCode);
  }

  /**
   * Fills this library with the demo catalog, racks, floor plan and copies.
   * Off in production unless DEMO_SEED_ENABLED=true, so real libraries can't be
   * filled with sample data by accident.
   */
  @Post('catalog/seed')
  @HttpCode(HttpStatus.OK)
  @RequireOrgRole(OrgRole.OWNER, OrgRole.ADMIN)
  async seedDemo(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
  ): Promise<{ success: boolean; message: string }> {
    if (!isDemoSeedEnabled(this.configService)) {
      throw new ForbiddenException('Demo data is disabled on this server');
    }
    await this.catalogService.seedLibrary(orgId, libraryId);
    return { success: true, message: 'Demo catalog successfully populated.' };
  }
}
