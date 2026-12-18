/**
 * Camera/image barcode decoding via ZXing.
 *
 * ZXing is plain JavaScript and works in every browser with a camera API
 * (the native BarcodeDetector is missing on desktop Chrome for Windows,
 * Firefox and Safari). It's imported lazily, so it only downloads when a
 * scanner actually opens.
 */
import type { BrowserMultiFormatReader } from '@zxing/browser';

/** What is being scanned, which narrows the formats ZXing looks for (faster and fewer misreads). */
export type ScanKind = 'card' | 'copy';

export async function createBarcodeReader(kind: ScanKind): Promise<BrowserMultiFormatReader> {
  const [{ BrowserMultiFormatReader }, { BarcodeFormat, DecodeHintType }] = await Promise.all([
    import('@zxing/browser'),
    import('@zxing/library'),
  ]);
  const formats =
    kind === 'card'
      ? [BarcodeFormat.QR_CODE, BarcodeFormat.CODE_128] // library cards carry a QR code and a Code 128
      : [
          // book and copy labels: the usual library 1D symbologies, ISBN/EAN, plus QR labels
          BarcodeFormat.CODE_128,
          BarcodeFormat.CODE_39,
          BarcodeFormat.CODABAR,
          BarcodeFormat.EAN_13,
          BarcodeFormat.EAN_8,
          BarcodeFormat.UPC_A,
          BarcodeFormat.QR_CODE,
        ];
  const hints = new Map<any, any>([
    [DecodeHintType.POSSIBLE_FORMATS, formats],
    [DecodeHintType.TRY_HARDER, true],
  ]);
  return new BrowserMultiFormatReader(hints, { delayBetweenScanAttempts: 120, delayBetweenScanSuccess: 600 });
}

/** Decodes a still image (used for checks and tests; the scanner itself reads the live camera). */
export async function decodeImageUrl(url: string, kind: ScanKind): Promise<string> {
  const reader = await createBarcodeReader(kind);
  const result = await reader.decodeFromImageUrl(url);
  return result.getText();
}

/** Why the camera can't be used yet, before asking for permission. Null when it can be tried. */
export function cameraUnavailableReason(): string | null {
  if (typeof window !== 'undefined' && window.isSecureContext === false) {
    return 'Camera scanning needs a secure (HTTPS) page. Open the app over HTTPS, or type the code instead.';
  }
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    return "This browser can't use a camera here. Type the code instead.";
  }
  return null;
}

/** A plain-language message for a failure from getUserMedia / ZXing. */
export function describeCameraError(err: unknown): string {
  const name = (err as { name?: string })?.name;
  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return "Camera access was blocked. Allow the camera for this site in your browser's settings, or type the code instead.";
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'No camera was found on this device. Type the code instead.';
    case 'NotReadableError':
    case 'AbortError':
      return 'The camera is in use by another app or tab. Close it and try again.';
    default:
      return "Couldn't start the camera. Type the code instead.";
  }
}
