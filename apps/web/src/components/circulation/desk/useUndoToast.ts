import { useToast, ToastVariant } from '../../ui/Toast';
import { useRefreshDesk } from './queries';

const UNDO_MS = 10_000;

/**
 * Confirms a desk action with an Undo button for 10 seconds.
 * A plain function, not a mutation: the dialog that showed it may be gone by the time Undo is pressed.
 */
export function useUndoToast() {
  const { showToast } = useToast();
  const refresh = useRefreshDesk();
  return (message: string, variant: ToastVariant, undo: () => Promise<unknown>, undoneMessage: string) =>
    showToast(message, variant, UNDO_MS, {
      label: 'Undo',
      onClick: async () => {
        try {
          await undo();
          showToast(undoneMessage, 'success');
        } catch (err) {
          showToast((err as Error).message || "That couldn't be undone", 'error', 6000);
        }
        void refresh();
      },
    });
}
