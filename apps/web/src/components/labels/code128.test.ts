import { describe, expect, it } from 'vitest';
import { BitArray, Code128Reader } from '@zxing/library';
import { QUIET_ZONE_MODULES, UnsupportedBarcodeError, encodeCode128, encodeCode128Values } from './code128';
import { paginateLabels } from './labelTemplates';

/** Decodes our encoding with ZXing's reader, as a scanner would see one row of the label. */
function decodeWithZxing(widths: number[]): string {
  const total = widths.reduce((a, b) => a + b, 0) + QUIET_ZONE_MODULES * 2;
  const row = new BitArray(total);
  let x = QUIET_ZONE_MODULES;
  widths.forEach((w, i) => {
    if (i % 2 === 0) for (let j = 0; j < w; j++) row.set(x + j);
    x += w;
  });
  return new Code128Reader().decodeRow(0, row, new Map()).getText();
}

describe('encodeCode128', () => {
  it.each(['CP-00121', 'CP-00142', 'COPY-1', 'abc xyz~!', '0', '123'])('round-trips %s through a real decoder', (value) => {
    expect(decodeWithZxing(encodeCode128(value))).toBe(value);
  });

  it('uses the denser code set C for even-length digit strings', () => {
    expect(encodeCode128Values('123456')).toEqual([105, 12, 34, 56, expect.any(Number), 106]);
    expect(decodeWithZxing(encodeCode128('123456'))).toBe('123456');
    expect(encodeCode128Values('12345')[0]).toBe(104);
  });

  it('computes the checksum', () => {
    // Start B (104) + "A" (33·1) = 137 → 137 mod 103 = 34.
    expect(encodeCode128Values('A')).toEqual([104, 33, 34, 106]);
  });

  it('every symbol is 11 modules wide and the stop is 13', () => {
    const widths = encodeCode128('CP-00121');
    // Start + 8 chars + checksum = 10 symbols of 11 modules, plus the 13-module stop.
    expect(widths.reduce((a, b) => a + b, 0)).toBe(10 * 11 + 13);
  });

  it('rejects empty and non-printable values', () => {
    expect(() => encodeCode128('')).toThrow(UnsupportedBarcodeError);
    expect(() => encodeCode128('CPé')).toThrow(UnsupportedBarcodeError);
    expect(() => encodeCode128('a\tb')).toThrow(UnsupportedBarcodeError);
  });
});

describe('paginateLabels', () => {
  it('fills sheets and pads the last one', () => {
    const sheets = paginateLabels([1, 2, 3, 4, 5], 3);
    expect(sheets).toEqual([
      [1, 2, 3],
      [4, 5, null],
    ]);
  });

  it('skips used positions on the first sheet only', () => {
    expect(paginateLabels(['a', 'b', 'c'], 4, 2)).toEqual([
      [null, null, 'a', 'b'],
      ['c', null, null, null],
    ]);
  });

  it('clamps skip to the sheet', () => {
    expect(paginateLabels(['a'], 3, 99)).toEqual([[null, null, 'a']]);
    expect(paginateLabels(['a'], 3, -4)).toEqual([['a', null, null]]);
  });
});
