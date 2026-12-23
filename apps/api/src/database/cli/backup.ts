import { backUp } from '../backup/backup';
import { loadEnvFile } from '../servers';

/** npm run backup -w apps/api -- <folder>. BACKUP_DIR, or "backups", when no folder is given. */
const env = loadEnvFile();
backUp(env, process.argv[2] || env.BACKUP_DIR || 'backups', console.log)
  .then((folder) => console.log(`Backup finished: ${folder}`))
  .catch((err) => {
    console.error(`No backup was made. ${(err as Error).message || err}`);
    process.exit(1);
  });
