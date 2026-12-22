import React, { useState } from 'react';
import { Copy, Download } from 'lucide-react';
import { Button } from '../ui/Button';
import { useToast } from '../ui/Toast';

/** Shown once, so it only goes on after the person says they've kept them. */
export const RecoveryCodes: React.FC<{ codes: string[]; onDone: () => void }> = ({ codes, onDone }) => {
  const { showToast } = useToast();
  const [saved, setSaved] = useState(false);
  const text = codes.join('\n');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      showToast('Codes copied.', 'success');
    } catch {
      showToast("This browser didn't allow copying. Write them down or download them.", 'error');
    }
  };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
      <p style={{ margin: 0, fontSize: '14px' }}>
        <strong>Keep these recovery codes somewhere safe.</strong> Each one gets you in once if you lose your phone. You won't see them
        again.
      </p>
      <ul className="recovery-codes" aria-label="Recovery codes">
        {codes.map((code) => (
          <li key={code}>{code}</li>
        ))}
      </ul>
      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
        <Button size="sm" variant="secondary" iconLeft={<Copy size={14} />} onClick={() => void copy()}>
          Copy
        </Button>
        <a
          className="btn secondary sm"
          download="library-recovery-codes.txt"
          href={`data:text/plain;charset=utf-8,${encodeURIComponent(`Library Platform recovery codes\n\n${text}\n`)}`}
        >
          <Download size={14} aria-hidden="true" /> Download
        </a>
      </div>
      <label className="check-row">
        <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
        <span>I've saved my recovery codes</span>
      </label>
      <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
        <Button variant="primary" disabled={!saved} onClick={onDone}>
          Done
        </Button>
      </div>
    </div>
  );
};
