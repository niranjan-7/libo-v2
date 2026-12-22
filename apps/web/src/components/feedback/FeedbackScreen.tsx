import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FeedbackDto, StaffFeedbackDto } from '@library/contracts';
import { api, withSignal } from '../../api/client';
import { formatDate } from '../../lib/dates';
import { useDeskIds } from '../circulation/desk/queries';
import { useLibraryModel } from '../shell/useLibraryModel';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { FormField, Textarea } from '../ui/Input';
import { PageHead } from '../ui/PageHead';
import { Pill } from '../ui/Pill';
import { PromptDialog } from '../ui/PromptDialog';
import { SectionStatus } from '../ui/SectionStatus';
import { EmptyState } from '../ui/StateIndicators';
import { Switch } from '../ui/Switch';
import { useToast } from '../ui/Toast';

const useKey = () => {
  const { orgId, libraryId } = useDeskIds();
  return ['feedback', orgId, libraryId];
};

export const FeedbackScreen: React.FC = () => (useLibraryModel().effectiveRole === 'READER' ? <ReaderView /> : <StaffView />);

const Message: React.FC<{ message: FeedbackDto; from?: string }> = ({ message, from }) => (
  <div>
    <p>{message.body}</p>
    <small>{[from, formatDate(message.sentAt)].filter(Boolean).join(' · ')}</small>
    {message.reply && (
      <p>
        <strong>Library:</strong> {message.reply}
      </p>
    )}
  </div>
);

const ReaderView: React.FC = () => {
  const { orgId, libraryId } = useDeskIds();
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const key = useKey();
  const [body, setBody] = useState('');
  const [anonymous, setAnonymous] = useState(false);
  const query = useQuery({
    queryKey: [...key, 'mine'],
    queryFn: ({ signal }) => withSignal(signal, () => api.feedback.mine(orgId!, libraryId!)),
    enabled: !!orgId && !!libraryId,
  });
  const send = useMutation({
    mutationFn: () => api.feedback.send(orgId!, libraryId!, { body, anonymous }),
    onSuccess: () => {
      setBody('');
      showToast('Thank you. The library has your message.', 'success');
      void queryClient.invalidateQueries({ queryKey: key });
    },
  });
  return (
    <div style={{ display: 'grid', gap: '20px' }}>
      <PageHead title="Suggestion Box" about="Tell the library what could be better, or what you like. For a book you'd like it to buy, use Suggest a Book." />
      <Card>
        <form
          className="stack-form"
          onSubmit={(e) => {
            e.preventDefault();
            send.mutate();
          }}
        >
          <FormField label="Your message" htmlFor="feedback-body">
            <Textarea id="feedback-body" rows={4} maxLength={2000} required value={body} onChange={(e) => setBody(e.target.value)} />
          </FormField>
          <Switch
            label="Send without my name"
            description="We won't keep who sent it, so the library can't answer you."
            checked={anonymous}
            onChange={setAnonymous}
          />
          {send.isError && (
            <p role="alert" className="form-problem">
              {(send.error as Error).message}
            </p>
          )}
          <div>
            <Button type="submit" variant="primary" disabled={send.isPending || !body.trim()}>
              {send.isPending ? 'Sending...' : 'Send'}
            </Button>
          </div>
        </form>
      </Card>
      <SectionStatus query={query} loadingMessage="Loading your messages...">
        {(messages) =>
          messages.length > 0 && (
            <section>
              <h2 style={{ fontSize: '17px' }}>Your messages</h2>
              <ul className="card plain-list">
                {messages.map((m) => (
                  <li key={m.feedbackId}>
                    <Message message={m} />
                    <Pill variant={m.done ? 'green' : 'neutral'}>{m.reply ? 'Answered' : m.done ? 'Done' : 'Sent'}</Pill>
                  </li>
                ))}
              </ul>
            </section>
          )
        }
      </SectionStatus>
    </div>
  );
};

const StaffView: React.FC = () => {
  const { orgId, libraryId } = useDeskIds();
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const key = useKey();
  const [replying, setReplying] = useState<StaffFeedbackDto | null>(null);
  const query = useQuery({
    queryKey: [...key, 'all'],
    queryFn: ({ signal }) => withSignal(signal, () => api.feedback.list(orgId!, libraryId!)),
    enabled: !!orgId && !!libraryId,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: key });
  const setDone = useMutation({
    mutationFn: (m: StaffFeedbackDto) => api.feedback.setDone(orgId!, libraryId!, m.feedbackId, !m.done),
    onError: (err: Error) => showToast(err.message, 'error'),
    onSettled: refresh,
  });
  return (
    <div>
      <PageHead title="Suggestion Box" about="What readers wrote. Answer them, or mark a message as done." />
      <SectionStatus query={query} loadingMessage="Loading messages...">
        {(messages) =>
          messages.length === 0 ? (
            <EmptyState title="No messages" description="Readers write from Suggestion Box in their menu." />
          ) : (
            <ul className="card plain-list">
              {messages.map((m) => (
                <li key={m.feedbackId}>
                  <Message message={m} from={m.senderName ?? 'Sent without a name'} />
                  <div className="row-actions">
                    {m.done && <Pill variant="green">{m.reply ? 'Answered' : 'Done'}</Pill>}
                    {m.canReply && (
                      <Button size="sm" onClick={() => setReplying(m)}>
                        Reply
                      </Button>
                    )}
                    {!m.reply && (
                      <Button size="sm" variant="ghost" disabled={setDone.isPending} onClick={() => setDone.mutate(m)}>
                        {m.done ? 'Not done yet' : 'Mark as done'}
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )
        }
      </SectionStatus>
      {replying && (
        <PromptDialog
          title={`Reply to ${replying.senderName}`}
          description="They get a notification. A reply can't be changed later."
          label="Your reply"
          multiline
          maxLength={2000}
          confirmLabel="Send reply"
          onConfirm={async (reply) => {
            await api.feedback.reply(orgId!, libraryId!, replying.feedbackId, reply);
            void refresh();
          }}
          onClose={() => setReplying(null)}
        >
          <blockquote className="home-empty">{replying.body}</blockquote>
        </PromptDialog>
      )}
    </div>
  );
};
