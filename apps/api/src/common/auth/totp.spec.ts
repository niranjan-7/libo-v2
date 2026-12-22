import { deviceName } from './sessions';
import { decryptSecret, encryptSecret, fromBase32, hashRecoveryCode, matchTotp, newRecoveryCodes, newTotpSecret, toBase32, totpCode, totpUri } from './totp';

describe('authenticator codes', () => {
  // RFC 6238 appendix B, last six digits
  const secret = toBase32(Buffer.from('12345678901234567890'));
  it.each([
    [59, '287082'],
    [1111111109, '081804'],
    [1234567890, '005924'],
    [20000000000, '353130'],
  ])('matches the standard at %i seconds', (seconds, code) => {
    expect(totpCode(secret, Math.floor(seconds / 30))).toBe(code);
  });

  it('accepts a code half a minute early or late, and only once', () => {
    const at = 1_700_000_000_000;
    const step = Math.floor(at / 30_000);
    expect(matchTotp(secret, totpCode(secret, step - 1), 0, at)).toBe(step - 1);
    expect(matchTotp(secret, totpCode(secret, step + 1), 0, at)).toBe(step + 1);
    expect(matchTotp(secret, totpCode(secret, step - 2), 0, at)).toBeNull();
    expect(matchTotp(secret, totpCode(secret, step), step, at)).toBeNull();
  });

  it('makes secrets that survive base32 and encryption, but not the wrong key', () => {
    const fresh = newTotpSecret();
    expect(fresh).toMatch(/^[A-Z2-7]{32}$/);
    expect(toBase32(fromBase32(fresh))).toBe(fresh);
    expect(decryptSecret(encryptSecret(fresh, 'key'), 'key')).toBe(fresh);
    expect(() => decryptSecret(encryptSecret(fresh, 'key'), 'other')).toThrow();
    expect(totpUri(fresh, 'a+b@x.test')).toBe(
      `otpauth://totp/Library%20Platform%3Aa%2Bb%40x.test?secret=${fresh}&issuer=Library%20Platform`,
    );
  });

  it('makes ten recovery codes that can be typed loosely', () => {
    const codes = newRecoveryCodes();
    expect(new Set(codes).size).toBe(10);
    expect(codes[0]).toMatch(/^[A-Z2-7]{5}-[A-Z2-7]{5}$/);
    expect(hashRecoveryCode(` ${codes[0].toLowerCase().replace('-', ' ')}`)).toBe(hashRecoveryCode(codes[0]));
  });
});

describe('deviceName', () => {
  it.each([
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36 Edg/140.0', 'Edge on Windows'],
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1', 'Safari on iPhone'],
    ['Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36', 'Chrome on Android'],
    [undefined, 'Unknown browser'],
  ])('%s', (ua, name) => expect(deviceName(ua)).toBe(name));
});
