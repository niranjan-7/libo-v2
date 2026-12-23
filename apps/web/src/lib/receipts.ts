export interface ReceiptLine {
  text: string;
  detail?: string;
}
export interface ReceiptOffer {
  title: string;
  /** Offers with the same one, such as books lent to one reader one after another, share a receipt */
  group: string;
  line: ReceiptLine;
}

type Listener = (offer: ReceiptOffer) => void;
let listener: Listener | null = null;

/** Something a receipt can be printed for. Whether one is, and how, is the library's choice. */
export const offerReceipt = (offer: ReceiptOffer) => listener?.(offer);

export function onReceiptOffer(next: Listener): () => void {
  listener = next;
  return () => {
    if (listener === next) listener = null;
  };
}
