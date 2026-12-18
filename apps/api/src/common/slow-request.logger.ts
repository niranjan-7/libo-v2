import { Logger } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';

const logger = new Logger('SlowRequest');

/** Logs any request slower than `thresholdMs`, with a route shape (ids removed) that is easy to aggregate. */
export function slowRequestLogger(thresholdMs: number) {
  return (req: Request, res: Response, next: NextFunction) => {
    const start = process.hrtime.bigint();
    res.on('finish', () => {
      const ms = Number(process.hrtime.bigint() - start) / 1e6;
      if (ms < thresholdMs) return;
      const route = (req.originalUrl || req.url).split('?')[0].replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, ':id');
      logger.warn(`${req.method} ${route} ${res.statusCode} took ${Math.round(ms)} ms`);
    });
    next();
  };
}
