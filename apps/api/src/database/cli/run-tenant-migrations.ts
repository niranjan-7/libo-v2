import { migrateTenants } from '../migrate';
import { loadEnvFile } from '../servers';

/** Every organization's database, or only the one whose id is given. */
async function run() {
  const results = await migrateTenants(loadEnvFile(), process.argv[2]);
  for (const { databaseName, organizationId, status, applied, error } of results) {
    if (status === 'ok') console.log(`  ${databaseName} (org ${organizationId}): ${applied} migration(s) applied`);
    else console.error(`  ${databaseName} (org ${organizationId}): FAILED: ${error}`);
  }
  const failed = results.filter((r) => r.status === 'failed').length;
  console.log(`\nTenant migration complete. Success: ${results.length - failed}, Failed: ${failed}`);
  if (process.argv[2] && results.length === 0) throw new Error('No organization with that id has a database that is ready.');
  if (failed > 0) {
    throw new Error('Organizations that failed and are not up to date answer 503 until this succeeds. Fix the cause and run it again.');
  }
}

run().catch((err) => {
  console.error((err as Error).message || err);
  process.exit(1);
});
