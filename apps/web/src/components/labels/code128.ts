/**
 * Code 128 encoder for copy barcode labels.
 *
 * Uses code set C for all-digit values of even length (denser), and code set B otherwise,
 * which covers printable ASCII (space to ~) — every barcode format the app uses.
 */

// Bar/space widths for symbol values 0–106 (106 is the stop pattern, which has 7 elements).
const PATTERNS = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213',
  '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132',
  '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211',
  '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
  '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331',
  '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111',
  '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214',
  '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141',
  '114131', '311141', '411131', '211412', '211214', '211232', '2331112',
];

const START_B = 104;
const START_C = 105;
const STOP = 106;

/** Quiet zone on each side, in modules (the spec minimum is 10). */
export const QUIET_ZONE_MODULES = 10;

export class UnsupportedBarcodeError extends Error {}

/** Symbol values for `text`, including start, checksum and stop. */
export function encodeCode128Values(text: string): number[] {
  if (!text) throw new UnsupportedBarcodeError('Barcode is empty');

  let values: number[];
  if (/^\d+$/.test(text) && text.length % 2 === 0) {
    values = [START_C];
    for (let i = 0; i < text.length; i += 2) values.push(Number(text.slice(i, i + 2)));
  } else {
    values = [START_B];
    for (const char of text) {
      const code = char.charCodeAt(0);
      if (char.length !== 1 || code < 32 || code > 126) {
        throw new UnsupportedBarcodeError(`"${char}" can't be printed in a Code 128 label`);
      }
      values.push(code - 32);
    }
  }

  const checksum = values.reduce((sum, value, i) => sum + value * Math.max(i, 1), 0) % 103;
  return [...values, checksum, STOP];
}

/**
 * The barcode as alternating bar/space widths in modules, starting with a bar.
 * Excludes quiet zones.
 */
export function encodeCode128(text: string): number[] {
  return encodeCode128Values(text).flatMap((value) => PATTERNS[value].split('').map(Number));
}

/** Total width in modules, including both quiet zones. */
export function code128ModuleCount(widths: number[]): number {
  return widths.reduce((sum, w) => sum + w, 0) + QUIET_ZONE_MODULES * 2;
}
