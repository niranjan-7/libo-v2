/**
 * Contract check between the web app's API client and the API's routes.
 *
 * Every request the web client makes (apps/web/src/api/*.ts) must match a
 * route a controller actually serves, with the same HTTP method. The wallet
 * screen called /wallet/my-wallet while the API served /wallets/me, and nothing
 * noticed because the page swallowed the 404s. This test would have.
 *
 * Routes come from NestJS's own decorator metadata (no database or server
 * needed); client calls are read from the request(`...`) and downloadFile(`...`)
 * template literals.
 */
import 'reflect-metadata';
import * as fs from 'fs';
import * as path from 'path';
import { METHOD_METADATA, MODULE_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { RequestMethod } from '@nestjs/common';
import { AppModule } from './app.module';

interface Route {
  method: string;
  pattern: RegExp;
  path: string;
}

function collectControllers(moduleClass: any, seen = new Set<any>()): any[] {
  if (!moduleClass || seen.has(moduleClass)) return [];
  seen.add(moduleClass);
  const target = moduleClass.module ?? moduleClass; // dynamic modules ({ module, ... })
  const controllers: any[] = Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, target) ?? [];
  const imports: any[] = Reflect.getMetadata(MODULE_METADATA.IMPORTS, target) ?? [];
  return [...controllers, ...imports.flatMap((m) => collectControllers(m, seen))];
}

function joinPath(...parts: Array<string | string[] | undefined>): string {
  const joined = parts
    .map((p) => (Array.isArray(p) ? p[0] : p) ?? '')
    .filter(Boolean)
    .join('/');
  return ('/' + joined).replace(/\/+/g, '/').replace(/(.)\/$/, '$1');
}

function apiRoutes(): Route[] {
  const routes: Route[] = [];
  for (const controller of new Set(collectControllers(AppModule))) {
    const base = Reflect.getMetadata(PATH_METADATA, controller);
    for (const name of Object.getOwnPropertyNames(controller.prototype)) {
      const handler = controller.prototype[name];
      if (typeof handler !== 'function') continue;
      const method = Reflect.getMetadata(METHOD_METADATA, handler);
      if (method === undefined) continue;
      const routePath = joinPath(base, Reflect.getMetadata(PATH_METADATA, handler));
      routes.push({
        method: RequestMethod[method],
        path: routePath,
        pattern: new RegExp('^' + routePath.replace(/:[A-Za-z]+/g, '[^/]+') + '$'),
      });
    }
  }
  return routes;
}

function clientCalls(): Array<{ method: string; url: string; raw: string }> {
  const source = ['client.ts', 'community.ts', 'discovery.ts', 'engagement.ts', 'insight.ts', 'ownership.ts'].map((f) => fs.readFileSync(path.resolve(__dirname, '../../web/src/api', f), 'utf8')).join('\n');
  const calls: Array<{ method: string; url: string; raw: string }> = [];
  const re = /(?:request|downloadFile)(?:<[^>]*>)?\(\s*`([^`]+)`(?:\s*,\s*\{[^}]*?method:\s*'([A-Z]+)')?/gs;
  let m: RegExpExecArray | null;
  while ((m = re.exec(source))) {
    const url = m[1]
      .split('?')[0]
      .replace(/\$\{(?:qs|q|query|params)\}$/, '') // appended query strings
      .replace(/\$\{[^}]+\}/g, 'x') // path parameters
      .replace(/(.)\/$/, '$1');
    calls.push({ method: m[2] ?? 'GET', url, raw: m[1] });
  }
  return calls;
}

describe('web API client ↔ API routes', () => {
  const routes = apiRoutes();
  const calls = clientCalls();

  it('finds the routes and the client calls (guards against the parsers silently matching nothing)', () => {
    expect(routes.length).toBeGreaterThan(80);
    expect(calls.length).toBeGreaterThan(80);
    expect(routes.some((r) => r.method === 'GET' && r.path === '/organizations/:orgId/libraries/:libraryId/wallets/me')).toBe(true);
  });

  it('only calls routes the API serves, with the right method', () => {
    const unmatched = calls
      .filter((c) => !routes.some((r) => r.method === c.method && r.pattern.test(c.url)))
      .map((c) => `${c.method} ${c.raw}`);
    expect(unmatched).toEqual([]);
  });
});
