import { migrateControlPlane } from '../migrate';
import { loadEnvFile } from '../servers';

migrateControlPlane(loadEnvFile())
  .then((applied) => {
    console.log(`Control plane up to date. ${applied.length} migration(s) applied.`);
    applied.forEach((name) => console.log(` - ${name}`));
  })
  .catch((err) => {
    console.error('Control-plane migration failed:', err);
    process.exit(1);
  });
