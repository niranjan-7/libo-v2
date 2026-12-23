import { restoreEverything, restoreOrganization } from '../backup/restore';
import { loadEnvFile } from '../servers';

/**
 *   npm run restore -w apps/api -- <backup folder> --yes
 *   npm run restore -w apps/api -- <backup folder> --organization <id or short name> --yes
 */
async function run() {
  const args = process.argv.slice(2);
  const sure = args.includes('--yes');
  const at = args.indexOf('--organization');
  const which = at >= 0 ? args[at + 1] : undefined;
  const folder = args.find((a, i) => !a.startsWith('--') && (at < 0 || i !== at + 1));
  if (!folder || (at >= 0 && (!which || which.startsWith('--')))) throw new Error('Use: restore <backup folder> [--organization <id or short name>] --yes');
  const what = which ? `the organization "${which}"` : 'every account, organization and library';
  if (!sure) throw new Error(`This puts ${what} back as it was in ${folder}. Later changes no longer show. Add --yes to go ahead.`);

  const env = loadEnvFile();
  const old = which ? [await restoreOrganization(env, folder, which, console.log)] : await restoreEverything(env, folder, console.log);
  const kept = old.filter(Boolean);
  console.log(`Restored ${what}.`);
  if (kept.length) console.log(`What was there before is kept as: ${kept.join(', ')}. Drop these databases once you are sure.`);
}

run().catch((err) => {
  console.error((err as Error).message || err);
  process.exit(1);
});
