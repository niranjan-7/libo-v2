import { InitialTenantSchema1700000000001 } from './1700000000001-InitialTenantSchema';
import { CreateReaderAccessRequests1700000000002 } from './1700000000002-CreateReaderAccessRequests';
import { AddLibraryCardNumbers1700000000003 } from './1700000000003-AddLibraryCardNumbers';
import { AddForeignKeyIndexes1700000000004 } from './1700000000004-AddForeignKeyIndexes';
import { AddNotificationPreferences1700000000005 } from './1700000000005-AddNotificationPreferences';
import { AddWishlistAndReading1700000000006 } from './1700000000006-AddWishlistAndReading';
import { AddCopyCareAndFineRules1700000000007 } from './1700000000007-AddCopyCareAndFineRules';
import { AddSavedSearchesAndReportSchedules1700000000008 } from './1700000000008-AddSavedSearchesAndReportSchedules';
import { AddSuggestionsTransfersAndKiosks1700000000009 } from './1700000000009-AddSuggestionsTransfersAndKiosks';
import { AddDeskAndAdminEssentials1700000000010 } from './1700000000010-AddDeskAndAdminEssentials';
import { AddCommunityAndFamily1700000000011 } from './1700000000011-AddCommunityAndFamily';
import { AddCatalogSearch1700000000012 } from './1700000000012-AddCatalogSearch';
import { AddLendingAndEngagement1700000000013 } from './1700000000013-AddLendingAndEngagement';
import { AddLoanPlan1700000000014 } from './1700000000014-AddLoanPlan';

/**
 * Every tenant-database migration, in order. The single list used for
 * provisioning, fleet upgrades and the CLI (they used to keep separate lists,
 * and two of them had fallen behind).
 */
export const TENANT_MIGRATIONS = [
  InitialTenantSchema1700000000001,
  CreateReaderAccessRequests1700000000002,
  AddLibraryCardNumbers1700000000003,
  AddForeignKeyIndexes1700000000004,
  AddNotificationPreferences1700000000005,
  AddWishlistAndReading1700000000006,
  AddCopyCareAndFineRules1700000000007,
  AddSavedSearchesAndReportSchedules1700000000008,
  AddSuggestionsTransfersAndKiosks1700000000009,
  AddDeskAndAdminEssentials1700000000010,
  AddCommunityAndFamily1700000000011,
  AddCatalogSearch1700000000012,
  AddLendingAndEngagement1700000000013,
  AddLoanPlan1700000000014,
];

/** The number of the newest migration: what `schema_version` says once a database is up to date. */
export const TENANT_SCHEMA_VERSION = TENANT_MIGRATIONS[TENANT_MIGRATIONS.length - 1].name.slice(-13);
