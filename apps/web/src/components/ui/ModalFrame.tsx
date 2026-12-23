import React, { useEffect, useRef } from 'react';
import { useModalFocus } from './useModalFocus';

interface ModalFrameProps extends React.HTMLAttributes<HTMLDivElement> {
  /** What a screen reader calls it */
  label: string;
  /** For Escape */
  onClose: () => void;
}

/** The backdrop of a pop-up that draws its own box: named, keeps the keyboard inside, and closes with Escape. */
export const ModalFrame: React.FC<ModalFrameProps> = ({ label, onClose, style, ...rest }) => {
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useModalFocus(ref, true);
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeRef.current();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
  return <div ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-label={label} style={{ outline: 'none', ...style }} {...rest} />;
};
