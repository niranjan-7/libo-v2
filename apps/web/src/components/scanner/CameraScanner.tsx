import React, { useEffect, useRef, useState } from 'react';
import type { IScannerControls } from '@zxing/browser';
import { Camera } from 'lucide-react';
import { Dialog } from '../ui/Dialog';
import { Button } from '../ui/Button';
import { ScanKind, cameraUnavailableReason, createBarcodeReader, describeCameraError } from './barcodeReader';

interface CameraScannerDialogProps {
  isOpen: boolean;
  onClose: () => void;
  /** Called once with the decoded text; the dialog closes itself. */
  onDetected: (text: string) => void;
  kind: ScanKind;
  title?: string;
  /** Stay open and hand back one code after another, for counting a shelf. */
  keepScanning?: boolean;
}

type Status = { state: 'starting' } | { state: 'scanning' } | { state: 'error'; message: string };

/** The same code held in front of the camera is read once, unless this long has passed. */
const REPEAT_MS = 3000;

/** Live camera preview that decodes until it reads one code, or until closed with `keepScanning`. */
export const CameraScannerDialog: React.FC<CameraScannerDialogProps> = ({
  isOpen,
  onClose,
  onDetected,
  kind,
  title,
  keepScanning = false,
}) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [status, setStatus] = useState<Status>({ state: 'starting' });
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const [deviceId, setDeviceId] = useState<string | undefined>(undefined);
  const [lastRead, setLastRead] = useState('');
  // Keep the latest callbacks without restarting the camera when the parent re-renders.
  const onDetectedRef = useRef(onDetected);
  onDetectedRef.current = onDetected;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!isOpen) return;
    const unavailable = cameraUnavailableReason();
    if (unavailable) {
      setStatus({ state: 'error', message: unavailable });
      return;
    }

    let controls: IScannerControls | null = null;
    let cancelled = false;
    let done = false;
    let last = { text: '', at: 0 };
    setStatus({ state: 'starting' });

    (async () => {
      try {
        const reader = await createBarcodeReader(kind);
        if (cancelled || !videoRef.current) return;
        const handle = (result: { getText(): string } | undefined) => {
          if (!result || done) return;
          if (keepScanning) {
            const text = result.getText().trim();
            const repeat = text === last.text && Date.now() - last.at < REPEAT_MS;
            last = { text, at: Date.now() };
            if (repeat) return;
            navigator.vibrate?.(60);
            setLastRead(text);
            onDetectedRef.current(text);
            return;
          }
          done = true;
          controls?.stop();
          navigator.vibrate?.(60);
          onDetectedRef.current(result.getText().trim());
          onCloseRef.current();
        };
        controls = deviceId
          ? await reader.decodeFromVideoDevice(deviceId, videoRef.current, (r) => handle(r))
          : await reader.decodeFromConstraints(
              // Prefer the back camera on phones; laptops fall back to whatever they have.
              { video: { facingMode: { ideal: 'environment' } }, audio: false },
              videoRef.current,
              (r) => handle(r),
            );
        if (cancelled) {
          controls.stop();
          return;
        }
        setStatus({ state: 'scanning' });
        // Device labels are only available once permission is granted.
        const { BrowserCodeReader } = await import('@zxing/browser');
        const devices = await BrowserCodeReader.listVideoInputDevices();
        if (!cancelled) setCameras(devices);
      } catch (err) {
        if (!cancelled) setStatus({ state: 'error', message: describeCameraError(err) });
      }
    })();

    return () => {
      cancelled = true;
      controls?.stop();
    };
  }, [isOpen, kind, deviceId, keepScanning]);

  // Fresh start each time the dialog opens.
  useEffect(() => {
    if (!isOpen) {
      setStatus({ state: 'starting' });
      setDeviceId(undefined);
      setLastRead('');
    }
  }, [isOpen]);

  const what = kind === 'card' ? 'the QR code or barcode on the library card' : "the book's barcode";

  return (
    <Dialog
      isOpen={isOpen}
      onClose={onClose}
      title={title ?? (kind === 'card' ? 'Scan library card' : 'Scan book barcode')}
      description={`Point the camera at ${what}. It reads automatically.`}
      icon={<Camera size={18} />}
      size="sm"
      footer={<Button onClick={onClose}>{keepScanning ? 'Done' : 'Type it instead'}</Button>}
    >
      {status.state === 'error' ? (
        <div role="alert" style={{ padding: '18px', borderRadius: '12px', background: 'var(--canvas)', fontSize: '13px', lineHeight: 1.5 }}>
          {status.message}
        </div>
      ) : (
        <div className="scanner-viewport">
          <video ref={videoRef} className="scanner-video" muted playsInline aria-hidden="true" />
          <div className={`scanner-frame ${kind === 'card' ? 'square' : 'wide'}`} aria-hidden="true" />
          <div className="scanner-status" role="status" aria-live="polite">
            {status.state === 'starting' ? 'Starting camera…' : lastRead ? `Read ${lastRead}` : 'Scanning…'}
          </div>
        </div>
      )}

      {cameras.length > 1 && status.state !== 'error' && (
        <label style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '12px', fontSize: '12px' }}>
          Camera
          <select
            className="field-select"
            value={deviceId ?? ''}
            onChange={(e) => setDeviceId(e.target.value || undefined)}
            style={{ flex: 1 }}
          >
            <option value="">Default (back camera if available)</option>
            {cameras.map((c, i) => (
              <option key={c.deviceId} value={c.deviceId}>
                {c.label || `Camera ${i + 1}`}
              </option>
            ))}
          </select>
        </label>
      )}
    </Dialog>
  );
};

interface CameraScanButtonProps {
  kind: ScanKind;
  onScanned: (text: string) => void;
  /** Accessible name, e.g. "Scan the borrower's card with the camera". */
  label?: string;
  disabled?: boolean;
  keepScanning?: boolean;
}

/** Camera icon button that opens the scanner and hands back what it read. */
export const CameraScanButton: React.FC<CameraScanButtonProps> = ({ kind, onScanned, label, disabled, keepScanning }) => {
  const [open, setOpen] = useState(false);
  const name = label ?? (kind === 'card' ? 'Scan library card with camera' : 'Scan barcode with camera');
  return (
    <>
      <button
        type="button"
        className="icon-btn"
        onClick={() => setOpen(true)}
        disabled={disabled}
        aria-label={name}
        title={name}
        style={{ flexShrink: 0, width: '40px', height: '40px' }}
      >
        <Camera size={17} />
      </button>
      <CameraScannerDialog isOpen={open} onClose={() => setOpen(false)} onDetected={onScanned} kind={kind} keepScanning={keepScanning} />
    </>
  );
};
