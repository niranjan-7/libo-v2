import { fingerprint, normalizePath, scrub, topFrame } from './error-scrub';
import { responseStatus } from '../../common/filters/error-reporting.filter';
import { BadRequestException, InternalServerErrorException } from '@nestjs/common';

describe('error monitoring helpers', () => {
  it('removes emails, tokens and query strings', () => {
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abc_def-123';
    const text = `Failed for asha@example.com with Bearer abc.def.ghi at /api/x?token=secret ${jwt} key ${'a'.repeat(40)}`;
    const out = scrub(text);
    expect(out).not.toMatch(/asha@example\.com|abc\.def\.ghi|secret|eyJ|aaaaaaaaaa/);
    expect(out).toContain('[email]');
    expect(out).toContain('Bearer [token]');
    expect(out).toContain('[redacted]');
  });

  it('cuts long text', () => {
    expect(scrub('x '.repeat(2000), 100)).toHaveLength(100);
  });

  it('turns page paths into patterns', () => {
    expect(normalizePath('/l/df83171a-d136-4fd1-980e-ed1df45f1c46/catalog/261fb286-c7af-4e8e-be9c-8a61f288af9a?x=1')).toBe(
      '/l/:id/catalog/:id',
    );
    expect(normalizePath(null)).toBeNull();
  });

  it('groups the same error at the same place, whatever the ids, line numbers or build', () => {
    const stackA = 'Error: boom\n    at Loans.checkout (/app/dist/loans.service.js:120:11)\n    at node:internal/x:1:1';
    const stackB = 'Error: boom\n    at Loans.checkout (/app/dist/loans.service.js:131:9)';
    expect(topFrame(stackA)).toBe('at Loans.checkout (/app/dist/loans.service.js');
    expect(fingerprint('API', 'Error', 'Loan 41 for 0b0f2a2e-1111-4111-8111-111111111111 failed', stackA)).toBe(
      fingerprint('API', 'Error', 'Loan 97 for 9c9c2a2e-2222-4222-8222-222222222222 failed', stackB),
    );
    const web1 = 'TypeError: x\n    at render (https://lib.example/assets/index-Dy_PADJ9.js:1:2345)';
    const web2 = 'TypeError: x\n    at render (https://lib.example/assets/index-XHkK9-i_.js:1:9999)';
    expect(fingerprint('WEB', 'TypeError', 'x', web1)).toBe(fingerprint('WEB', 'TypeError', 'x', web2));
    expect(fingerprint('API', 'Error', 'boom', stackA)).not.toBe(fingerprint('WEB', 'Error', 'boom', stackA));
    expect(fingerprint('API', 'Error', 'boom', stackA)).not.toBe(fingerprint('API', 'Error', 'other', stackA));
  });

  it('records only server errors', () => {
    expect(responseStatus(new BadRequestException())).toBe(400);
    expect(responseStatus(new InternalServerErrorException())).toBe(500);
    expect(responseStatus(new Error('x'))).toBe(500);
    expect(responseStatus(Object.assign(new Error('timeout'), { code: '57014' }))).toBe(503);
  });
});
