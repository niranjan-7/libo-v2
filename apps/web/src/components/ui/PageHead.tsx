import React from 'react';

/** A page's title, one line about it, and its main buttons. */
export const PageHead: React.FC<{ title: string; about: string; children?: React.ReactNode }> = ({ title, about, children }) => (
  <div className="page-head">
    <div>
      <h1>{title}</h1>
      <p>{about}</p>
    </div>
    {children && <div className="head-actions">{children}</div>}
  </div>
);
