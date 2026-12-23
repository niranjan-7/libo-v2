import { RefObject, useEffect, useRef } from 'react';

const CAN_FOCUS = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

/** Everything open that keeps the keyboard to itself, innermost last. */
const open: symbol[] = [];

/** Focus returns only if it went away with the dialog; not if something else has taken it since. */
function giveBack(back: Element | null, ref: RefObject<HTMLElement>, isOpen: RefObject<boolean>) {
  const el = ref.current;
  if (isOpen.current && el) return; // still open after all
  const lost = document.activeElement === document.body || !!el?.contains(document.activeElement);
  if (lost && back instanceof HTMLElement && back.isConnected) back.focus({ preventScroll: true });
}

/**
 * Keeps the keyboard inside a dialog or drawer while it is open: focus moves in when it opens, Tab goes round
 * inside it, and closing puts focus back where it was. The element needs tabIndex={-1}.
 */
export function useModalFocus(ref: RefObject<HTMLElement>, isOpen: boolean) {
  // Read while rendering: by the time effects run, a field with autoFocus has already taken it.
  const wasOpen = useRef(false);
  const before = useRef<Element | null>(null);
  if (isOpen && !wasOpen.current) before.current = document.activeElement;
  wasOpen.current = isOpen;

  useEffect(() => {
    if (!isOpen) return;
    const id = Symbol('modal');
    open.push(id);
    if (!ref.current?.contains(document.activeElement)) ref.current?.focus({ preventScroll: true });
    const onKeyDown = (e: KeyboardEvent) => {
      const el = ref.current;
      if (e.key !== 'Tab' || !el || open[open.length - 1] !== id) return;
      const all = [...el.querySelectorAll<HTMLElement>(CAN_FOCUS)].filter((x) => x.tabIndex >= 0 && x.getClientRects().length > 0);
      if (all.length === 0) return e.preventDefault();
      const now = document.activeElement;
      const first = all[0];
      const last = all[all.length - 1];
      const outside = !el.contains(now) || now === el;
      if (e.shiftKey ? outside || now === first : outside || now === last) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      open.splice(open.indexOf(id), 1);
      const back = before.current;
      queueMicrotask(() => giveBack(back, ref, wasOpen));
    };
  }, [isOpen, ref]);
}
