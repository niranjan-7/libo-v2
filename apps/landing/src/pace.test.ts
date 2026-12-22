import { describe, expect, it } from 'vitest';
import { filmTime, progressAt } from './pace';

describe('pace', () => {
  it('runs from the first picture to the last and never backwards', () => {
    expect(filmTime(0)).toBe(0);
    expect(filmTime(1)).toBe(1);
    let before = 0;
    for (let p = 0; p <= 1; p += 0.01) {
      expect(filmTime(p)).toBeGreaterThanOrEqual(before);
      before = filmTime(p);
    }
  });

  // The button moves the page along with the video; if these disagree, the picture jumps when it hands over.
  it('puts the page where the video is', () => {
    for (let f = 0; f <= 1; f += 0.05) expect(filmTime(progressAt(f))).toBeCloseTo(f, 9);
  });
});
