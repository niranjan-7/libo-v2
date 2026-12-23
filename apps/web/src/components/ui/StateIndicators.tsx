import React from 'react';
import { AlertCircle, Inbox, Loader2, RefreshCw } from 'lucide-react';
import { Button } from './Button';

export interface EmptyStateProps {
  title?: string;
  description?: string;
  icon?: React.ReactNode;
  action?: {
    label: string;
    onClick: () => void;
  };
  className?: string;
}

export const EmptyState: React.FC<EmptyStateProps> = ({
  title = 'No items found',
  description = 'There are currently no records to display in this view.',
  icon,
  action,
  className = '',
}) => {
  return (
    <div className={`empty-state ${className}`}>
      <div
        style={{
          width: '44px',
          height: '44px',
          borderRadius: '14px',
          background: 'var(--canvas)',
          color: 'var(--muted)',
          display: 'inline-grid',
          placeItems: 'center',
          marginBottom: '14px',
        }}
      >
        {icon || <Inbox size={22} />}
      </div>
      <strong>{title}</strong>
      <p style={{ margin: '0 auto 16px', maxWidth: '420px', fontSize: '12px', lineHeight: 1.55 }}>
        {description}
      </p>
      {action && (
        <Button variant="primary" size="sm" onClick={action.onClick}>
          {action.label}
        </Button>
      )}
    </div>
  );
};

export interface LoadingStateProps {
  message?: string;
  submessage?: string;
  /** "rows" (default): placeholder lines shaped like the content. "spinner": a compact spinner. */
  variant?: 'rows' | 'spinner';
  rows?: number;
}

/**
 * Loading placeholder. Grey outlines shaped like the content read as "almost there"
 * on a slow connection, where a lone spinner reads as "stuck"; the message is still
 * announced to screen readers.
 */
export const LoadingState: React.FC<LoadingStateProps> = ({
  message = 'Loading...',
  submessage,
  variant = 'rows',
  rows = 4,
}) => {
  if (variant === 'rows') {
    return (
      <div role="status" aria-label={message} className="loading-rows">
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="loading-row" aria-hidden="true">
            <span className="skeleton loading-row-avatar" />
            <span className="loading-row-lines">
              <span className="skeleton skeleton-line" style={{ width: `${72 - (i % 3) * 14}%` }} />
              <span className="skeleton skeleton-line" style={{ width: `${44 - (i % 2) * 10}%` }} />
            </span>
          </div>
        ))}
        <small className="loading-rows-message">{message}</small>
      </div>
    );
  }
  return (
    <div
      role="status"
      style={{
        padding: '48px 24px',
        textAlign: 'center',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Loader2
        size={32}
        color="var(--accent-text)"
        style={{ animation: 'spin 1s linear infinite', marginBottom: '12px' }}
      />
      <strong style={{ fontSize: '14px', color: 'var(--text)' }}>{message}</strong>
      {submessage && (
        <small style={{ color: 'var(--muted)', fontSize: '12px', marginTop: '4px' }}>
          {submessage}
        </small>
      )}
    </div>
  );
};

/** Stand-in for a whole page while its code downloads (shown by the route Suspense boundary). */
export const PageSkeleton: React.FC = () => (
  <div role="status" aria-label="Loading page" className="page-skeleton">
    <span className="skeleton" style={{ width: '38%', height: 30 }} aria-hidden="true" />
    <span className="skeleton skeleton-line" style={{ width: '60%' }} aria-hidden="true" />
    <div className="page-skeleton-tiles" aria-hidden="true">
      {[0, 1, 2, 3].map((i) => (
        <span key={i} className="skeleton" style={{ height: 96, borderRadius: 14 }} />
      ))}
    </div>
    <LoadingState message="Loading page..." rows={3} />
  </div>
);

export interface ErrorStateProps {
  title?: string;
  message?: string;
  onRetry?: () => void;
}

export const ErrorState: React.FC<ErrorStateProps> = ({
  title = 'Something went wrong',
  message = 'An unexpected error occurred while loading this section.',
  onRetry,
}) => {
  return (
    <div
      role="alert"
      style={{
        border: '1px solid var(--danger)',
        background: 'color-mix(in srgb, var(--danger) 30%, var(--surface))',
        borderRadius: 'var(--radius)',
        padding: '32px 24px',
        textAlign: 'center',
      }}
    >
      <div
        style={{
          width: '44px',
          height: '44px',
          borderRadius: '14px',
          background: 'var(--danger)',
          color: 'var(--danger-text)',
          display: 'inline-grid',
          placeItems: 'center',
          marginBottom: '12px',
        }}
      >
        <AlertCircle size={22} />
      </div>
      <h3 style={{ margin: '0 0 6px', fontSize: '16px', fontWeight: 800 }}>{title}</h3>
      <p style={{ margin: '0 auto 16px', maxWidth: '420px', fontSize: '12px', color: 'var(--muted)' }}>
        {message}
      </p>
      {onRetry && (
        <Button variant="secondary" size="sm" onClick={onRetry} iconLeft={<RefreshCw size={13} />}>
          Try again
        </Button>
      )}
    </div>
  );
};

export interface ProgressBarProps {
  value: number; // 0 - 100
  label?: string;
  ariaLabel?: string;
}

export const ProgressBar: React.FC<ProgressBarProps> = ({
  value,
  label,
  ariaLabel = 'Progress',
}) => {
  const clamped = Math.min(100, Math.max(0, value));

  return (
    <div>
      {label && (
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11px', fontWeight: 700, marginBottom: '6px' }}>
          <span>{label}</span>
          <span>{clamped}%</span>
        </div>
      )}
      <div
        className="progress"
        role="progressbar"
        aria-valuenow={clamped}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={ariaLabel}
      >
        <span className="progress-bar" style={{ width: `${clamped}%` }} />
      </div>
    </div>
  );
};
