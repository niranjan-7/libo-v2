import { ConflictException, ForbiddenException, HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { TwoFactorSetupDto } from '@library/contracts';
import { closeOtherSessions } from '../../common/auth/sessions';
import {
  decryptSecret, encryptSecret, hashRecoveryCode, matchTotp, newRecoveryCodes, newTotpSecret, totpUri,
} from '../../common/auth/totp';

const MAX_WRONG_CODES = 5;
const LOCK_MINUTES = 15;

type CodeCheck = 'ok' | 'wrong' | 'locked' | 'off';

/** Two-step sign-in: a code from an authenticator app, or a recovery code, after the password. */
@Injectable()
export class TwoFactorService {
  constructor(
    private readonly controlPlane: DataSource,
    private readonly config: ConfigService,
  ) {}

  async status(userId: string): Promise<{ enabled: boolean; recoveryCodesLeft: number }> {
    const [row] = await this.controlPlane.query(
      `SELECT cardinality("recovery_hashes") AS "left" FROM "user_two_factor" WHERE "user_id" = $1 AND "enabled_at" IS NOT NULL`,
      [userId],
    );
    return { enabled: !!row, recoveryCodesLeft: row?.left ?? 0 };
  }

  /** Makes a new secret, which does nothing until `enable` gets a code made from it. */
  async setup(user: { userId: string; email: string }): Promise<TwoFactorSetupDto> {
    const secret = newTotpSecret();
    const rows = await this.controlPlane.query(
      `INSERT INTO "user_two_factor" ("user_id", "secret_encrypted") VALUES ($1, $2)
       ON CONFLICT ("user_id") DO UPDATE SET "secret_encrypted" = EXCLUDED."secret_encrypted", "last_used_step" = 0
         WHERE "user_two_factor"."enabled_at" IS NULL
       RETURNING "user_id"`,
      [user.userId, encryptSecret(secret, this.key)],
    );
    if (rows.length === 0) throw new ConflictException('Two-step sign-in is already on.');
    return { secret, uri: totpUri(secret, user.email) };
  }

  /** Turns it on and signs out every other device: those got in with the password alone. */
  async enable(user: { userId: string; sessionId: string }, code: string): Promise<string[]> {
    this.demand(await this.check(user.userId, code, false));
    const codes = newRecoveryCodes();
    await this.controlPlane.transaction(async (manager) => {
      await manager.query(
        `UPDATE "user_two_factor" SET "enabled_at" = COALESCE("enabled_at", NOW()), "recovery_hashes" = $2 WHERE "user_id" = $1`,
        [user.userId, codes.map(hashRecoveryCode)],
      );
      await closeOtherSessions(manager, user.sessionId, user.userId);
    });
    return codes;
  }

  /** New recovery codes; the old ones stop working. */
  async renewRecoveryCodes(userId: string, code: string): Promise<string[]> {
    await this.verify(userId, code);
    const codes = newRecoveryCodes();
    await this.controlPlane.query(`UPDATE "user_two_factor" SET "recovery_hashes" = $2 WHERE "user_id" = $1`, [
      userId,
      codes.map(hashRecoveryCode),
    ]);
    return codes;
  }

  async disable(userId: string, code: string): Promise<void> {
    await this.verify(userId, code);
    await this.controlPlane.query(`DELETE FROM "user_two_factor" WHERE "user_id" = $1`, [userId]);
  }

  /** Throws unless the code is right. Five wrong ones lock codes for 15 minutes. */
  async verify(userId: string, code: string): Promise<void> {
    this.demand(await this.check(userId, code, true));
  }

  private demand(result: CodeCheck): void {
    if (result === 'locked') {
      throw new HttpException(`Too many wrong codes. Try again in ${LOCK_MINUTES} minutes.`, HttpStatus.TOO_MANY_REQUESTS);
    }
    if (result === 'off') throw new ConflictException('Start setting up two-step sign-in again.');
    if (result === 'wrong') throw new ForbiddenException("That code isn't right. Check the app and try again.");
  }

  /** Returns instead of throwing, so the count of wrong codes is saved. */
  private check(userId: string, code: string, enabled: boolean): Promise<CodeCheck> {
    return this.controlPlane.transaction(async (manager) => {
      const [row] = await manager.query(
        `SELECT "secret_encrypted", "last_used_step"::int AS "lastStep", "recovery_hashes", "failed_codes",
                COALESCE("locked_until" > NOW(), FALSE) AS "locked"
         FROM "user_two_factor" WHERE "user_id" = $1 AND ("enabled_at" IS NOT NULL) = $2 FOR UPDATE`,
        [userId, enabled],
      );
      if (!row) return 'off';
      if (row.locked) return 'locked';

      const step = /^\d{6}$/.test(code.replace(/\s/g, ''))
        ? matchTotp(decryptSecret(row.secret_encrypted, this.key), code.replace(/\s/g, ''), row.lastStep)
        : null;
      const recovery = hashRecoveryCode(code);
      if (step === null && !row.recovery_hashes.includes(recovery)) {
        await manager.query(
          `UPDATE "user_two_factor"
           SET "failed_codes" = CASE WHEN "failed_codes" + 1 >= $2 THEN 0 ELSE "failed_codes" + 1 END,
               "locked_until" = CASE WHEN "failed_codes" + 1 >= $2 THEN NOW() + make_interval(mins => $3) END
           WHERE "user_id" = $1`,
          [userId, MAX_WRONG_CODES, LOCK_MINUTES],
        );
        return 'wrong';
      }
      await manager.query(
        `UPDATE "user_two_factor"
         SET "failed_codes" = 0, "locked_until" = NULL, "last_used_step" = COALESCE($2::bigint, "last_used_step"),
             "recovery_hashes" = CASE WHEN $2::bigint IS NULL THEN array_remove("recovery_hashes", $3::text) ELSE "recovery_hashes" END
         WHERE "user_id" = $1`,
        [userId, step, recovery],
      );
      return 'ok';
    });
  }

  private get key(): string {
    return this.config.get<string>('TWO_FACTOR_KEY') || this.config.getOrThrow<string>('JWT_SECRET');
  }
}
