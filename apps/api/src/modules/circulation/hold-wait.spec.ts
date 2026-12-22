import { estimateWaitDays } from './hold-wait';

describe('estimateWaitDays', () => {
  it('is what is left of the current loan for the next in line', () => {
    expect(estimateWaitDays(1, [4], 14)).toBe(10);
  });

  it('adds a whole loan for each reader ahead', () => {
    expect(estimateWaitDays(3, [4], 14)).toBe(38);
  });

  it('shares the queue between the copies', () => {
    expect(estimateWaitDays(1, [4, 12], 14)).toBe(4); // clamped: "any day now" is still a few days
    expect(estimateWaitDays(2, [4, 12], 14)).toBe(10);
    expect(estimateWaitDays(3, [4, 12], 14)).toBe(18);
  });

  it('counts a copy set aside for someone as about to go out', () => {
    expect(estimateWaitDays(1, [null], 14)).toBe(14);
  });

  it('does not promise a long overdue book for today', () => {
    expect(estimateWaitDays(1, [60], 20)).toBe(5);
  });

  it('gives no estimate without a copy to lend', () => {
    expect(estimateWaitDays(1, [], 14)).toBeNull();
  });
});
