import path from 'path';
import { config } from 'dotenv';

export const REPO_ROOT = path.resolve(__dirname, '../../..');

// Same database settings as the API. Real environment variables (CI) win over the file.
config({ path: path.join(REPO_ROOT, '.env'), quiet: true } as Parameters<typeof config>[0]);

// Ports of their own, so a running dev API (3000) or web server (5173) is left alone.
export const API_PORT = Number(process.env.E2E_API_PORT || 3180);
export const WEB_PORT = Number(process.env.E2E_WEB_PORT || 5180);
/** Where the API sends its email: nothing listens unless a test opens its mailbox. */
export const SMTP_PORT = Number(process.env.E2E_SMTP_PORT || 3190);
export const API_ORIGIN = `http://localhost:${API_PORT}`;
export const WEB_ORIGIN = `http://localhost:${WEB_PORT}`;
