import React, { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { paths } from '../shell/navigation';

const SECTIONS: { title: string; text: string[] }[] = [
  {
    title: 'What we keep',
    text: [
      'Your name, your email address, and a scrambled form of your password that nobody can read back.',
      'Your library memberships and card numbers, and what you borrow, reserve, owe and pay.',
      'What you add yourself: want-to-read lists, reading goals, saved searches, reviews, comments, collections and book suggestions.',
      'The events and volunteer shifts you signed up for and whether you came, the reading challenges you finished, and the books you offered to the library.',
      'Quotes and notes you keep on books. Library staff can\'t see them in the app.',
      'The messages we sent you, and which devices you are signed in on (the browser and system, and when you last used it).',
      'A log of actions such as checkouts and changed settings, so mistakes can be traced.',
    ],
  },
  {
    title: 'Why',
    text: [
      'To run the library: to know who has which book, when it is due, and who is next in line for it.',
      'We do not sell it, show adverts, or track you on other sites. The only cookie is the one that keeps you signed in.',
    ],
  },
  {
    title: 'Who can see it',
    text: [
      'Staff of your library see your name, email address, card number, loans, holds and fines. They do not see your reading page, goals or want-to-read list.',
      'Other readers see your name on the reviews, comments and public collections you publish.',
      'Nobody can look up what you read. If you choose to have a public profile, readers of your library see your name, your reviews and badges, and the books you read if you show them. Making it private again hides all of it at once.',
      'Each organization has its own separate database, so other organizations see nothing.',
      "When someone looks up a book's details, only its ISBN, title and author go to Open Library. Emails are sent through your library's email provider.",
    ],
  },
  {
    title: 'Children',
    text: [
      "A parent or guardian agrees on the child's behalf before a card goes under their account. They then see the child's loans, holds and fines, and set limits.",
      'Of the date of birth we keep only the day the child turns 18. From that day the parent sees nothing any more.',
      "A child's card has no public profile, and the name is never on a leaderboard. The parent can download or delete what we hold about the child under Family.",
    ],
  },
  {
    title: 'How long',
    text: [
      'Once a returned loan is old enough, your name is taken off it, as long as nothing is owed on it. Each library sets how old: two years unless it chose otherwise, and ten at most.',
      'Your reading history is yours to decide on: while you keep it, the loans in it stay linked to you. On the My Reading page you can turn it off or clear it.',
    ],
  },
  {
    title: 'What you can do',
    text: [
      'Download everything we hold about you, at any time, from My Account.',
      'Delete your account there too, once every book is back and every fine is paid. Your name, email address, lists, reviews and messages are removed. The library keeps its counts of loans and its record of money, without your name.',
      'If something about you is wrong, or you have a question about your data, ask the staff at your library.',
    ],
  },
];

/** What the platform keeps about people, in plain words. Anyone can read it, signed in or not. */
export const PrivacyScreen: React.FC = () => {
  useEffect(() => {
    document.title = 'What we keep about you · Library Platform';
  }, []);
  return (
    <main className="privacy-page">
      <Link to={paths.account} className="btn secondary sm">
        <ArrowLeft size={14} aria-hidden="true" /> Back
      </Link>
      <h1>What we keep about you</h1>
      {SECTIONS.map(({ title, text }) => (
        <section key={title}>
          <h2>{title}</h2>
          <ul>
            {text.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </section>
      ))}
    </main>
  );
};
