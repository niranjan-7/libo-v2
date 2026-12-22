import path from 'path';
import { defineConfig, devices } from '@playwright/test';
import { API_ORIGIN, API_PORT, REPO_ROOT, SMTP_PORT, WEB_ORIGIN, WEB_PORT } from './support/env';

const inCi = !!process.env.CI;

/**
 * Browser tests against the built API and web app. Run `npm run build` first,
 * then `npm run test:e2e`. PostgreSQL must be up with the control-plane migrations applied.
 */
export default defineConfig({
  testDir: './tests',
  globalSetup: require.resolve('./support/global-setup'),
  // The flows share one library, and the overdue sweep acts on all of it.
  workers: 1,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  forbidOnly: inCi,
  retries: inCi ? 1 : 0,
  reporter: inCi ? [['github'], ['list'], ['html', { open: 'never' }]] : [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: WEB_ORIGIN,
    locale: 'en-IN',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      name: 'api',
      command: 'node dist/apps/api/src/main.js',
      cwd: path.join(REPO_ROOT, 'apps/api'),
      url: `${API_ORIGIN}/api/v1/health`,
      env: {
        PORT: String(API_PORT),
        CORS_ORIGIN: WEB_ORIGIN,
        // Tests trigger the sweeps themselves, and never call out to Open Library.
        SCHEDULED_JOBS_ENABLED: 'false',
        // Email never leaves this computer (see support/mailbox.ts), whatever .env says.
        SMTP_HOST: '127.0.0.1',
        SMTP_PORT: String(SMTP_PORT),
        SMTP_USER: '',
        SMTP_PASSWORD: '',
        EMAIL_FROM: 'Library <library@library.test>',
        BOOK_LOOKUP_ENABLED: 'false',
        // Every test signs up its own readers, all from this computer.
        REGISTRATION_LIMIT: '500',
        DEMO_SEED_ENABLED: 'true',
      },
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      name: 'web',
      command: `npx vite preview --host localhost --port ${WEB_PORT} --strictPort`,
      cwd: path.join(REPO_ROOT, 'apps/web'),
      url: WEB_ORIGIN,
      env: { API_PROXY_TARGET: API_ORIGIN },
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
