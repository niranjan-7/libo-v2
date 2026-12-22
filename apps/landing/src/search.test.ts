import { describe, expect, it } from 'vitest';
import { BOOKS } from './books';
import { search } from './search';

const first = (q: string) => search(BOOKS, q)[0]?.title;

describe('search', () => {
  it.each([
    ['sherlok homes', 'The Adventures of Sherlock Holmes'],
    ['agatha cristie', 'The Mysterious Affair at Styles'],
    ['sultanas drem', 'Sultana’s Dream'],
    ['bronte', 'Jane Eyre'],
    ['frankenstien', 'Frankenstein'],
    ['the jungle bok', 'The Jungle Book'],
  ])('finds %s', (typed, title) => expect(first(typed)).toBe(title));

  it('searches by author and by year', () => {
    expect(search(BOOKS, 'tagor').map((b) => b.title).sort()).toEqual(['Gitanjali', 'The Home and the World']);
    expect(search(BOOKS, '1905')).toHaveLength(2);
  });

  it('finds nothing for nonsense or an empty box', () => {
    expect(search(BOOKS, 'zzqx')).toEqual([]);
    expect(search(BOOKS, '  ')).toEqual([]);
  });
});
