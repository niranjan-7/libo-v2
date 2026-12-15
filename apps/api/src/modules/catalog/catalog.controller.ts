import {
  Controller,
  Get,
  Post,
  Body,
  Param,
  Query,
  UseGuards,
  HttpCode,
  HttpStatus,
  ForbiddenException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  BookWorkDto,
  BookCopyDto,
  CatalogSearchResponse,
  FloorPlanResponse,
  RackDetailResponse,
  InventoryStatsResponse,
  OrgRole,
} from '@library/contracts';
import { CatalogService } from './catalog.service';
import { isDemoSeedEnabled } from '../../config/env.validation';
import { CatalogQueryDto, CreateBookCopyDto, InventoryQueryDto } from './dto/catalog.dto';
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
    private readonly configService: ConfigService,
  ) {}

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
  @RequireLibraryStaff()
  async createCopy(
    @Param('orgId') orgId: string,
    @Param('libraryId') libraryId: string,
    @Body() dto: CreateBookCopyDto,
  ): Promise<BookCopyDto> {
    return this.catalogService.createCopy(orgId, libraryId, dto);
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
