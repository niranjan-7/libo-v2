import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

// A fake ZXing reader: tests decide when (and whether) it "reads" a code.
const stop = vi.fn();
let emit: ((text: string) => void) | null = null;
const decodeFromConstraints = vi.fn(async (_c: unknown, _v: unknown, cb: (r: { getText(): string } | undefined) => void) => {
  emit = (text) => cb({ getText: () => text });
  return { stop };
});
vi.mock('./barcodeReader', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./barcodeReader')>()),
  createBarcodeReader: vi.fn(async () => ({ decodeFromConstraints, decodeFromVideoDevice: decodeFromConstraints })),
}));
vi.mock('@zxing/browser', () => ({ BrowserCodeReader: { listVideoInputDevices: vi.fn(async () => []) } }));

import { CameraScanButton, CameraScannerDialog } from './CameraScanner';
import { cameraUnavailableReason, describeCameraError } from './barcodeReader';
import { CardScanForm } from '../circulation/CardLookupPanel';

describe('camera availability and errors', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('explains that cameras need HTTPS on insecure pages', () => {
    vi.stubGlobal('isSecureContext', false);
    expect(cameraUnavailableReason()).toMatch(/HTTPS/);
  });

  it('explains when the browser has no camera API', () => {
    vi.stubGlobal('isSecureContext', true);
    vi.stubGlobal('navigator', { ...navigator, mediaDevices: undefined });
    expect(cameraUnavailableReason()).toMatch(/can't use a camera/);
  });

  it('turns camera errors into plain advice', () => {
    expect(describeCameraError({ name: 'NotAllowedError' })).toMatch(/blocked/);
    expect(describeCameraError({ name: 'NotFoundError' })).toMatch(/No camera/);
    expect(describeCameraError({ name: 'NotReadableError' })).toMatch(/in use/);
    expect(describeCameraError(new Error('weird'))).toMatch(/Couldn't start the camera/);
  });
});

describe('CameraScannerDialog', () => {
  beforeEach(() => {
    stop.mockClear();
    decodeFromConstraints.mockClear();
    emit = null;
    vi.stubGlobal('isSecureContext', true);
    vi.stubGlobal('navigator', { ...navigator, mediaDevices: { getUserMedia: vi.fn() }, vibrate: vi.fn() });
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('asks for the back camera, reads one code, then stops the camera and closes', async () => {
    const onDetected = vi.fn();
    const onClose = vi.fn();
    render(<CameraScannerDialog isOpen kind="card" onDetected={onDetected} onClose={onClose} />);

    await waitFor(() => expect(decodeFromConstraints).toHaveBeenCalled());
    expect(decodeFromConstraints.mock.calls[0][0]).toMatchObject({ video: { facingMode: { ideal: 'environment' } } });
    expect(await screen.findByText('Scanning…')).toBeTruthy();

    emit!('  7K3QD-X9M2A  ');
    emit!('ANOTHER-READ'); // later frames are ignored
    expect(onDetected).toHaveBeenCalledTimes(1);
    expect(onDetected).toHaveBeenCalledWith('7K3QD-X9M2A');
    expect(onClose).toHaveBeenCalled();
    expect(stop).toHaveBeenCalled();
  });

  it('shows why the camera could not start', async () => {
    decodeFromConstraints.mockRejectedValueOnce({ name: 'NotAllowedError' });
    render(<CameraScannerDialog isOpen kind="copy" onDetected={vi.fn()} onClose={vi.fn()} />);
    expect((await screen.findByRole('alert')).textContent).toMatch(/Camera access was blocked/);
  });

  it('releases the camera when closed without a scan', async () => {
    const { rerender } = render(<CameraScannerDialog isOpen kind="copy" onDetected={vi.fn()} onClose={vi.fn()} />);
    await screen.findByText('Scanning…');
    rerender(<CameraScannerDialog isOpen={false} kind="copy" onDetected={vi.fn()} onClose={vi.fn()} />);
    expect(stop).toHaveBeenCalled();
  });

  it('does not open the camera on an insecure page', async () => {
    vi.stubGlobal('isSecureContext', false);
    render(<CameraScannerDialog isOpen kind="card" onDetected={vi.fn()} onClose={vi.fn()} />);
    expect((await screen.findByRole('alert')).textContent).toMatch(/HTTPS/);
    expect(decodeFromConstraints).not.toHaveBeenCalled();
  });

  it('hands the scanned text to the field that opened it', async () => {
    const onScanned = vi.fn();
    render(<CameraScanButton kind="copy" onScanned={onScanned} />);
    fireEvent.click(screen.getByRole('button', { name: 'Scan barcode with camera' }));
    await waitFor(() => expect(emit).not.toBeNull());
    emit!('CP-00121');
    expect(onScanned).toHaveBeenCalledWith('CP-00121');
  });

  it('looks a library card up as soon as the camera reads it', async () => {
    const onSubmit = vi.fn();
    render(<CardScanForm onSubmit={onSubmit} loading={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'Library card number: scan with camera' }));
    await waitFor(() => expect(emit).not.toBeNull());
    emit!('7K3QD-X9M2A');
    expect(onSubmit).toHaveBeenCalledWith('7K3QD-X9M2A');
    await waitFor(() =>
      expect((screen.getByLabelText('Library card number') as HTMLInputElement).value).toBe('7K3QD-X9M2A'),
    );
  });
});
