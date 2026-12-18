import { classifyDatabaseError } from './database-unavailable.filter';

describe('classifyDatabaseError', () => {
  it('recognises timeouts', () => {
    expect(classifyDatabaseError({ driverError: { code: '57014' } })).toBe('timeout');
    expect(classifyDatabaseError(new Error('Query read timeout'))).toBe('timeout');
  });

  it('recognises an unavailable database', () => {
    expect(classifyDatabaseError(new Error('timeout exceeded when trying to connect'))).toBe('unavailable');
    expect(classifyDatabaseError(new Error('Connection terminated unexpectedly'))).toBe('unavailable');
    expect(classifyDatabaseError({ code: 'ECONNREFUSED', message: 'connect ECONNREFUSED 127.0.0.1:5432' })).toBe('unavailable');
    expect(classifyDatabaseError({ driverError: { code: '53300' } })).toBe('unavailable');
  });

  it('leaves ordinary errors alone', () => {
    expect(classifyDatabaseError({ driverError: { code: '23505' } })).toBeNull(); // unique violation
    expect(classifyDatabaseError(new Error('Book not found'))).toBeNull();
    expect(classifyDatabaseError(undefined)).toBeNull();
  });
});
