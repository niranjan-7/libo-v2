import 'reflect-metadata';
import { RequestMethod } from '@nestjs/common';
import { GUARDS_METADATA, METHOD_METADATA, MODULE_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { StaffPermission } from '@library/contracts';
import { AppModule } from '../../src/app.module';
import { REQUIRE_ADMIN_OR_KEY, REQUIRE_LIBRARY_STAFF_KEY } from '../../src/common/decorators/require-library-staff.decorator';
import { ORG_ROLES_KEY } from '../../src/common/decorators/require-org-role.decorator';

export interface ApiRoute {
  /** "GET ~/plans", where ~ is /organizations/:orgId/libraries/:libraryId */
  name: string;
  method: string;
  path: string;
  guards: string[];
  /** Permissions in the decorator, or undefined without it */
  staffOr?: StaffPermission[];
  adminOr?: StaffPermission[];
  orgRoles?: string[];
}

function controllers(module: any, seen = new Set<any>()): any[] {
  const target = module?.module ?? module; // dynamic modules
  if (!target || seen.has(target)) return [];
  seen.add(target);
  const of = (key: string): any[] => Reflect.getMetadata(key, target) ?? [];
  return [...of(MODULE_METADATA.CONTROLLERS), ...of(MODULE_METADATA.IMPORTS).flatMap((m) => controllers(m, seen))];
}

/** Every route the API serves with its access rules, from the decorators themselves. */
export function apiRoutes(): ApiRoute[] {
  const routes: ApiRoute[] = [];
  for (const controller of new Set(controllers(AppModule))) {
    for (const name of Object.getOwnPropertyNames(controller.prototype)) {
      const handler = controller.prototype[name];
      const method = typeof handler === 'function' ? Reflect.getMetadata(METHOD_METADATA, handler) : undefined;
      if (method === undefined) continue;
      const rule = (key: string) => Reflect.getMetadata(key, handler) ?? Reflect.getMetadata(key, controller);
      const guards = (on: any) => (Reflect.getMetadata(GUARDS_METADATA, on) ?? []).map((g: any) => g.name);
      const path = `/${Reflect.getMetadata(PATH_METADATA, controller)}/${Reflect.getMetadata(PATH_METADATA, handler)}`
        .replace(/\/+/g, '/')
        .replace(/(.)\/$/, '$1');
      routes.push({
        name: `${RequestMethod[method]} ${path.replace('/organizations/:orgId/libraries/:libraryId', '~')}`,
        method: RequestMethod[method].toLowerCase(),
        path,
        guards: [...guards(controller), ...guards(handler)],
        staffOr: rule(REQUIRE_LIBRARY_STAFF_KEY),
        adminOr: rule(REQUIRE_ADMIN_OR_KEY),
        orgRoles: rule(ORG_ROLES_KEY),
      });
    }
  }
  return routes;
}
