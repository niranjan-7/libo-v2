import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MyProfileDto, ReaderReviewDto, ReaderSummaryDto, SaveMyProfileRequest, ShelfBookDto } from '@library/contracts';
import { withSignal } from '../../api/client';
import { profilesApi } from '../../api/community';
import { formatDate } from '../../lib/dates';
import { useDeskIds } from '../circulation/desk/queries';
import { BookRow } from '../reading/BookRow';
import { paths } from '../shell/navigation';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { FormField, Textarea, TextInput } from '../ui/Input';
import { Pill } from '../ui/Pill';
import { SectionStatus } from '../ui/SectionStatus';
import { Switch } from '../ui/Switch';
import { useToast } from '../ui/Toast';

const followersText = (n: number) => `${n} ${n === 1 ? 'follower' : 'followers'}`;

/** The reader's own profile, readers who have a public one, and news from those they follow. */
export const ReadersPanel: React.FC = () => {
  const { orgId, libraryId } = useDeskIds();
  const [search, setSearch] = useState('');
  const [asked, setAsked] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const enabled = !!orgId && !!libraryId;
  const key = ['profiles', orgId, libraryId];
  const mine = useQuery({ queryKey: [...key, 'mine'], queryFn: ({ signal }) => withSignal(signal, () => profilesApi.mine(orgId!, libraryId!)), enabled });
  const feed = useQuery({ queryKey: [...key, 'feed'], queryFn: ({ signal }) => withSignal(signal, () => profilesApi.feed(orgId!, libraryId!)), enabled });
  const readers = useQuery({
    queryKey: [...key, 'readers', asked],
    queryFn: ({ signal }) => withSignal(signal, () => profilesApi.readers(orgId!, libraryId!, asked)),
    enabled,
  });

  return (
    <div className="branding-columns">
      <section className="card stack-form" aria-label="From readers you follow">
        <div className="card-title-row">
          <div>
            <h2>From readers you follow</h2>
            <small>New reviews, and books they finished</small>
          </div>
        </div>
        <SectionStatus query={feed} loadingMessage="Loading news...">
          {(items) =>
            items.length === 0 ? (
              <p className="home-empty">Nothing yet. Follow a reader to see what they read and think.</p>
            ) : (
              <ul className="plain-list feed-list">
                {items.map((item) => (
                  <li key={`${item.kind}-${item.userId}-${item.kind === 'REVIEW' ? item.review.reviewId : item.book.bookId}`}>
                    <div>
                      <button type="button" className="link-button" onClick={() => setOpenId(item.userId)}>
                        {item.name}
                      </button>{' '}
                      {item.kind === 'REVIEW' ? 'reviewed' : 'finished'}{' '}
                      <Link to={paths.book(libraryId!, item.kind === 'REVIEW' ? item.review.bookId : item.book.bookId)}>
                        {item.kind === 'REVIEW' ? item.review.bookTitle : item.book.title}
                      </Link>{' '}
                      <small>{formatDate(item.at)}</small>
                      {item.kind === 'REVIEW' && <ReviewText review={item.review} />}
                    </div>
                  </li>
                ))}
              </ul>
            )
          }
        </SectionStatus>
      </section>

      <div className="stack-form">
        <SectionStatus query={mine} loadingMessage="Loading your profile...">
          {(profile) => <MyProfileCard key={profile.userId} profile={profile} />}
        </SectionStatus>
        <section className="card stack-form" aria-label="Find readers">
          <div className="card-title-row">
            <div>
              <h2>Find readers</h2>
              <small>Only those who chose to have a public profile</small>
            </div>
          </div>
          <form
            role="search"
            style={{ display: 'flex', gap: '8px' }}
            onSubmit={(e) => {
              e.preventDefault();
              setAsked(search.trim());
            }}
          >
            <TextInput aria-label="Reader's name" placeholder="Name" maxLength={100} value={search} onChange={(e) => setSearch(e.target.value)} />
            <Button type="submit">Find</Button>
          </form>
          <SectionStatus query={readers} loadingMessage="Loading readers...">
            {(list) =>
              list.length === 0 ? (
                <p className="home-empty">{asked ? 'No public profile with that name.' : 'Nobody has a public profile yet.'}</p>
              ) : (
                <ul className="plain-list feed-list">
                  {list.map((r) => (
                    <li key={r.userId}>
                      <div>
                        <button type="button" className="link-button" onClick={() => setOpenId(r.userId)}>
                          {r.name}
                        </button>
                        {r.about && <p>{r.about}</p>}
                      </div>
                      <FollowButton reader={r} />
                    </li>
                  ))}
                </ul>
              )
            }
          </SectionStatus>
        </section>
      </div>
      {openId && <ReaderDialog userId={openId} onClose={() => setOpenId(null)} />}
    </div>
  );
};

const ReviewText: React.FC<{ review: ReaderReviewDto }> = ({ review }) => (
  <p>
    <span aria-label={`${review.rating} out of 5`}>{'★'.repeat(review.rating)}</span> <strong>{review.title}</strong>
    <br />
    {review.body}
  </p>
);

const FollowButton: React.FC<{ reader: Pick<ReaderSummaryDto, 'userId' | 'name' | 'following'> }> = ({ reader }) => {
  const { orgId, libraryId } = useDeskIds();
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const change = useMutation({
    mutationFn: () => profilesApi[reader.following ? 'unfollow' : 'follow'](orgId!, libraryId!, reader.userId),
    onError: (err: Error) => showToast(err.message, 'error'),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['profiles', orgId, libraryId] }),
  });
  return (
    <Button size="sm" disabled={change.isPending} aria-pressed={reader.following}
      aria-label={`${reader.following ? 'Following' : 'Follow'} ${reader.name}`} onClick={() => change.mutate()}>
      {reader.following ? 'Following' : 'Follow'}
    </Button>
  );
};

const MyProfileCard: React.FC<{ profile: MyProfileDto }> = ({ profile }) => {
  const { orgId, libraryId } = useDeskIds();
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const [form, setForm] = useState<SaveMyProfileRequest>({ visible: profile.visible, showShelf: profile.showShelf, about: profile.about });
  const save = useMutation({
    mutationFn: () => profilesApi.saveMine(orgId!, libraryId!, form),
    onSuccess: ({ visible }) => {
      showToast(visible ? 'Your profile is public.' : 'Your profile is private.', 'success');
      void queryClient.invalidateQueries({ queryKey: ['profiles', orgId, libraryId] });
    },
  });
  return (
    <section className="card" aria-label="Your profile">
      <form
        className="stack-form"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <div className="card-title-row">
          <div>
            <h2>Your profile</h2>
            <small>
              {profile.name}
              {profile.visible && ` · ${followersText(profile.followers)}`}
            </small>
          </div>
          <Pill variant={profile.visible ? 'green' : 'neutral'}>{profile.visible ? 'Public' : 'Private'}</Pill>
        </div>
        {!profile.allowed ? (
          <p className="home-empty">A parent looks after your card, so it can't have a public profile.</p>
        ) : (
          <>
            <Switch
              label="Public profile"
              description="Members of this library can find you by name, see your reviews and badges, and follow you."
              checked={form.visible}
              onChange={(visible) => setForm({ ...form, visible })}
            />
            {form.visible && (
              <>
                <Switch
                  label="Show the books I've read"
                  description={
                    profile.keepHistory
                      ? 'Books you returned here, from your reading history.'
                      : 'Your reading history is off, so nothing is shown until you turn it on under My Reading.'
                  }
                  checked={form.showShelf}
                  onChange={(showShelf) => setForm({ ...form, showShelf })}
                />
                <FormField label="About you" hint="Everyone can read this" htmlFor="profile-about">
                  <Textarea id="profile-about" rows={2} maxLength={300} value={form.about} onChange={(e) => setForm({ ...form, about: e.target.value })} />
                </FormField>
              </>
            )}
            {save.isError && (
              <p role="alert" className="form-problem">
                {(save.error as Error).message}
              </p>
            )}
            <div className="dialog-actions">
              <Button type="submit" variant="primary" size="sm" disabled={save.isPending}>
                {save.isPending ? 'Saving...' : 'Save'}
              </Button>
            </div>
          </>
        )}
      </form>
      {profile.following.length > 0 && <p className="home-empty">You follow {profile.following.map((r) => r.name).join(', ')}.</p>}
    </section>
  );
};

const ReaderDialog: React.FC<{ userId: string; onClose: () => void }> = ({ userId, onClose }) => {
  const { orgId, libraryId } = useDeskIds();
  const query = useQuery({
    queryKey: ['profiles', orgId, libraryId, 'reader', userId],
    queryFn: ({ signal }) => withSignal(signal, () => profilesApi.get(orgId!, libraryId!, userId)),
  });
  return (
    <Dialog isOpen onClose={onClose} title={query.data?.name ?? 'Reader'} description={query.data && followersText(query.data.followers)}>
      <SectionStatus query={query} loadingMessage="Loading the profile...">
        {(r) => (
          <div className="stack-form">
            <div className="row-actions">
              <FollowButton reader={r} />
            </div>
            {r.about && <p style={{ margin: 0 }}>{r.about}</p>}
            {r.badges.length > 0 && (
              <p className="row-actions" style={{ margin: 0 }}>
                {r.badges.map((name, i) => (
                  <Pill key={i} variant="blue">
                    {name}
                  </Pill>
                ))}
              </p>
            )}
            <h3>Reviews</h3>
            {r.reviews.length === 0 && <p className="home-empty">No reviews yet.</p>}
            {r.reviews.map((review) => (
              <div key={review.reviewId}>
                <Link to={paths.book(libraryId!, review.bookId)}>{review.bookTitle}</Link> <small>{formatDate(review.writtenAt)}</small>
                <ReviewText review={review} />
              </div>
            ))}
            {r.shelf && r.shelf.length > 0 && <Shelf books={r.shelf} libraryId={libraryId!} />}
          </div>
        )}
      </SectionStatus>
    </Dialog>
  );
};

const Shelf: React.FC<{ books: ShelfBookDto[]; libraryId: string }> = ({ books, libraryId }) => (
  <div>
    <h3>Books read</h3>
    <ul className="book-rows">
      {books.map((b) => (
        <BookRow key={b.bookId} to={paths.book(libraryId, b.bookId)} title={b.title} coverUrl={b.coverUrl ?? undefined} />
      ))}
    </ul>
  </div>
);
