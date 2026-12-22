import QRCode from 'qrcode';

/** SVG data URL of a QR code for the card number (SVG keeps it sharp when printed). */
export async function cardQrDataUrl(cardNumber: string): Promise<string> {
  const svg = await QRCode.toString(cardNumber, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
