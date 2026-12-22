import { call, libraryPath, register, World } from './api';
import { removeRun } from './db';

/** Builds a new organization and library for this run, and removes them afterwards. */
export default async function globalSetup() {
  const runId = Date.now().toString(36);
  try {
    const owner = await register(runId, 'owner', 'Olive Owner');
    const created = await call('POST', '/organizations', owner.token, {
      name: `E2E ${runId}`,
      slug: `e2e-${runId}`,
      initialLibraryName: 'E2E Branch',
    });
    const world: World = {
      runId,
      owner,
      orgId: created.organization.organizationId,
      libraryId: created.libraries[0].libraryId,
    };
    await call('POST', libraryPath(world, '/catalog/seed'), owner.token);
    process.env.E2E_WORLD = JSON.stringify(world); // read by the test workers
  } catch (err) {
    await removeRun(runId);
    throw err;
  }
  return () => removeRun(runId);
}
