import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { NoticeDto } from '@library/contracts';
import { Megaphone, X } from 'lucide-react';
import { api, withSignal } from '../../api/client';
import { useDeskIds } from '../circulation/desk/queries';

const HIDDEN_KEY = 'hidden_notices';
/** An edited notice shows again. */
const mark = (n: NoticeDto) => `${n.noticeId}@${n.updatedAt}`;
const hiddenBefore = (): string[] => {
  try {
    const saved = JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? '[]');
    return Array.isArray(saved) ? saved : [];
  } catch {
    return [];
  }
};

/** Today's notices from the library, above every page of it. Each can be hidden on this device. */
export const NoticeBanner: React.FC = () => {
  const { orgId, libraryId } = useDeskIds();
  const [hidden, setHidden] = useState(hiddenBefore);
  const { data } = useQuery({
    queryKey: ['notices', orgId, libraryId, 'current'],
    queryFn: ({ signal }) => withSignal(signal, () => api.notices.current(orgId!, libraryId!)),
    enabled: !!orgId && !!libraryId,
    staleTime: 5 * 60_000,
  });
  const shown = (data ?? []).filter((n) => !hidden.includes(mark(n)));
  if (shown.length === 0) return null;
  const hide = (n: NoticeDto) => {
    const next = [...hidden, mark(n)].slice(-50);
    setHidden(next);
    try {
      localStorage.setItem(HIDDEN_KEY, JSON.stringify(next));
    } catch {
      // Private browsing: it stays hidden until the page is reloaded.
    }
  };
  return (
    <section aria-label="Notices" className="notice-banners">
      {shown.map((n) => (
        <div key={n.noticeId} className={`notice-banner ${n.kind === 'CLOSURE' ? 'closure' : ''}`}>
          <Megaphone size={16} aria-hidden="true" />
          <div>
            <strong>{n.title}</strong>
            {n.body && <p>{n.body}</p>}
          </div>
          <button type="button" className="icon-btn" aria-label={`Hide notice: ${n.title}`} onClick={() => hide(n)}>
            <X size={14} />
          </button>
        </div>
      ))}
    </section>
  );
};
