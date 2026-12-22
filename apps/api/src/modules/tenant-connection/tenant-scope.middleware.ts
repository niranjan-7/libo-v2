import { Injectable, NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { TenantConnectionService } from './tenant-connection.service';

/** After a client hangs up, its request may still be running: keep its pools this much longer. */
const ABORTED_GRACE_MS = 30_000;

/** Keeps the tenant pools a request uses open until the reply is done. */
@Injectable()
export class TenantScopeMiddleware implements NestMiddleware {
  constructor(private readonly tenants: TenantConnectionService) {}

  use(_req: Request, res: Response, next: NextFunction) {
    const scope = this.tenants.openScope();
    res.once('close', () => {
      if (res.writableFinished) scope.end();
      else setTimeout(scope.end, ABORTED_GRACE_MS).unref();
    });
    scope.run(() => next());
  }
}
