import React, { useState } from 'react';

/**
 * A book's cover photo, laid over the generated cover art it sits in.
 * The art shows while the photo loads and stays if it fails, so a broken
 * or slow cover never leaves a blank box.
 */
export const CoverImage: React.FC<{ src?: string; title: string }> = ({ src, title }) => {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  if (!src || failedSrc === src) return null;
  return (
    <img
      className={`cover-img${loaded ? ' is-loaded' : ''}`}
      src={src}
      alt={`Cover of ${title}`}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onLoad={() => setLoaded(true)}
      onError={() => setFailedSrc(src)}
    />
  );
};
