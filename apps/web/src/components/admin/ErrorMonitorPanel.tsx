import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bug, CheckCircle2, ChevronDown, ChevronRight, FlaskConical } from 'lucide-react';
import type { ErrorEventSummaryDto } from '@library/contracts';
import { api, withSignal } from '../../api/client';
import { usePreferences } from '../preferences/usePreferences';
import { Button } from '../ui/Button';
import { Pill } from '../ui/Pill';
import { Tabs } from '../ui/Tabs';
import { Switch } from '../ui/Switch';
import { useToast } from '../ui/Toast';
import { EmptyState, ErrorState, LoadingState } from '../ui/StateIndicators';

const when = (iso: string) =>
  new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

type Status = 'open' | 'resolved';

/** Organization owners/admins: the app's grouped errors (API and browser), newest first. */
export const ErrorMonitorPanel: React.FC<{ orgId: string }> = ({ orgId }) => {
  const [status, setStatus] = useState<Status>('open');
  const [expanded, setExpanded] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const { showToast } = useToast();

  const listQuery = useQuery({
    queryKey: ['errors', orgId, status],
    queryFn: ({ signal }) => withSignal(signal, () => api.errors.list(orgId, status)),
    refetchInterval: 60_000,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['errors', orgId] });

  const resolve = useMutation({
    mutationFn: (errorId: string) => api.errors.resolve(orgId, errorId),
    onSuccess: () => {
      showToast('Marked resolved. It reopens if it happens again.', 'success');
      setExpanded(null);
      refresh();
    },
    onError: (e: Error) => showToast(e.message, 'error'),
  });

  const sendTests = async () => {
    await api.errors.sendTestError(orgId);
    // A crash in the browser, outside React, like a real one.
    setTimeout(() => {
      throw new Error('Test browser error from the admin page');
    });
    showToast('Sent a test API error and a test browser error.', 'success');
    setTimeout(refresh, 1500);
  };

  const items = listQuery.data?.items ?? [];
  const { preferences, save, isSaving } = usePreferences();

  return (
    <section
      aria-labelledby="error-monitor-heading"
      style={{
        background: 'var(--surface)',
        border: '1px solid var(--border)',
        borderRadius: 'var(--radius)',
        padding: '24px',
        boxShadow: 'var(--shadow)',
        display: 'flex',
        flexDirection: 'column',
        gap: '16px',
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px', flexWrap: 'wrap' }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <Bug size={20} color="var(--accent-text)" />
            <h2 id="error-monitor-heading" style={{ margin: 0, fontSize: '18px', fontWeight: 800 }}>
              App errors
            </h2>
          </div>
          <p style={{ color: 'var(--muted)', fontSize: '13px', margin: '4px 0 0 0' }}>
            Server errors and browser crashes in this organization, grouped. Emails and tokens are removed before saving.
          </p>
        </div>
        <Button variant="secondary" size="sm" iconLeft={<FlaskConical size={13} />} onClick={sendTests}>
          Send test errors
        </Button>
      </div>

      {preferences && listQuery.data && (
        <Switch
          label="Email me new errors"
          description={
            listQuery.data.emailConfigured
              ? 'At most once a day, for every organization you own or manage. No email when nothing is new.'
              : "Email isn't set up on this server yet, so nothing is sent."
          }
          checked={listQuery.data.emailConfigured && preferences.errorSummary !== false}
          disabled={isSaving || !listQuery.data.emailConfigured}
          onChange={(on) => save({ errorSummary: on }, { onError: (e: Error) => showToast(e.message, 'error') })}
        />
      )}

      <Tabs
        tabs={[
          { id: 'open', label: 'Open', count: status === 'open' ? items.length : undefined },
          { id: 'resolved', label: 'Resolved' },
        ]}
        activeTab={status}
        onChange={(id) => {
          setStatus(id as Status);
          setExpanded(null);
        }}
      />

      {listQuery.isPending ? (
        <LoadingState message="Loading errors…" />
      ) : listQuery.isError ? (
        <ErrorState message={listQuery.error.message} onRetry={() => listQuery.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState
          title={status === 'open' ? 'No open errors' : 'Nothing resolved yet'}
          description={status === 'open' ? 'Nothing has gone wrong that needs a look.' : 'Errors you mark resolved show here.'}
        />
      ) : (
        <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {items.map((e) => (
            <ErrorRow
              key={e.errorId}
              orgId={orgId}
              error={e}
              open={expanded === e.errorId}
              onToggle={() => setExpanded((cur) => (cur === e.errorId ? null : e.errorId))}
              onResolve={status === 'open' ? () => resolve.mutate(e.errorId) : undefined}
              resolving={resolve.isPending && resolve.variables === e.errorId}
            />
          ))}
        </ul>
      )}
    </section>
  );
};

const ErrorRow: React.FC<{
  orgId: string;
  error: ErrorEventSummaryDto;
  open: boolean;
  onToggle: () => void;
  onResolve?: () => void;
  resolving: boolean;
}> = ({ orgId, error: e, open, onToggle, onResolve, resolving }) => {
  const detail = useQuery({
    queryKey: ['error', orgId, e.errorId],
    queryFn: ({ signal }) => withSignal(signal, () => api.errors.get(orgId, e.errorId)),
    enabled: open,
  });

  return (
    <li style={{ border: '1px solid var(--border)', borderRadius: '12px', background: 'var(--canvas)' }}>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        style={{
          width: '100%',
          display: 'flex',
          alignItems: 'flex-start',
          gap: '10px',
          padding: '12px 14px',
          background: 'none',
          border: 0,
          color: 'inherit',
          textAlign: 'left',
          cursor: 'pointer',
        }}
      >
        {open ? <ChevronDown size={16} style={{ marginTop: 2 }} /> : <ChevronRight size={16} style={{ marginTop: 2 }} />}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
            <Pill variant={e.source === 'API' ? 'blue' : 'yellow'}>{e.source === 'API' ? 'Server' : 'Browser'}</Pill>
            <strong style={{ fontSize: '14px', overflowWrap: 'anywhere' }}>
              {e.name}: {e.message}
            </strong>
          </div>
          <div style={{ fontSize: '12px', color: 'var(--muted)', marginTop: '4px', overflowWrap: 'anywhere' }}>
            {e.route ?? 'Unknown place'} · last {when(e.lastSeen)} · first {when(e.firstSeen)}
          </div>
        </div>
        <span
          aria-label={`${e.count} times`}
          style={{ fontWeight: 800, fontSize: '14px', whiteSpace: 'nowrap', color: e.count > 1 ? 'var(--text)' : 'var(--muted)' }}
        >
          ×{e.count}
        </span>
      </button>

      {open && (
        <div style={{ padding: '0 14px 14px 40px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
          {detail.isPending ? (
            <LoadingState message="Loading details…" />
          ) : detail.isError ? (
            <ErrorState message={detail.error.message} onRetry={() => detail.refetch()} />
          ) : (
            <>
              <div style={{ fontSize: '12px', color: 'var(--muted)' }}>
                {detail.data.statusCode ? `HTTP ${detail.data.statusCode} · ` : ''}
                Release {detail.data.release ?? 'unknown'}
                {detail.data.resolvedAt ? ` · resolved ${when(detail.data.resolvedAt)}` : ''}
              </div>
              <pre
                style={{
                  margin: 0,
                  padding: '12px',
                  maxHeight: '320px',
                  overflow: 'auto',
                  fontSize: '11px',
                  lineHeight: 1.5,
                  background: 'var(--surface)',
                  border: '1px solid var(--border)',
                  borderRadius: '8px',
                  whiteSpace: 'pre-wrap',
                  overflowWrap: 'anywhere',
                }}
              >
                {detail.data.stack ?? 'No stack trace was recorded.'}
              </pre>
              {onResolve && (
                <div>
                  <Button size="sm" iconLeft={<CheckCircle2 size={13} />} onClick={onResolve} isLoading={resolving}>
                    Mark resolved
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </li>
  );
};

