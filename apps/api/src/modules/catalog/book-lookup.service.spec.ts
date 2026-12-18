import { ConfigService } from '@nestjs/config';
import { BookLookupService, normalizeIsbn } from './book-lookup.service';

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));

describe('BookLookupService', () => {
  let fetchMock: jest.SpyInstance;
  const make = (enabled?: string) => new BookLookupService(new ConfigService({ BOOK_LOOKUP_ENABLED: enabled }));

  beforeEach(() => {
    fetchMock = jest.spyOn(global, 'fetch');
  });
  afterEach(() => jest.restoreAllMocks());

  it('normalizes ISBNs and rejects other lengths', () => {
    expect(normalizeIsbn('978-0-14-118776-1')).toBe('9780141187761');
    expect(normalizeIsbn('0-306-40615-x')).toBe('030640615X');
    expect(normalizeIsbn('12345')).toBeUndefined();
    expect(normalizeIsbn(undefined)).toBeUndefined();
  });

  it('maps Open Library details for an ISBN', async () => {
    fetchMock.mockReturnValue(
      json({
        'ISBN:9780141187761': {
          title: 'Animal Farm',
          authors: [{ name: 'George Orwell' }],
          publishers: [{ name: 'Penguin' }],
          publish_date: 'March 2008',
          cover: { medium: 'https://covers.openlibrary.org/b/id/1-M.jpg' },
          notes: { value: 'A fable.' },
        },
      }),
    );
    const result = await make().lookupIsbn('978-0-14-118776-1');
    expect(fetchMock.mock.calls[0][0]).toContain('bibkeys=ISBN:9780141187761');
    expect(result).toEqual({
      isbn: '978-0-14-118776-1',
      found: true,
      title: 'Animal Farm',
      subtitle: undefined,
      authors: ['George Orwell'],
      publisher: 'Penguin',
      publicationYear: 2008,
      synopsis: 'A fable.',
      coverUrl: 'https://covers.openlibrary.org/b/id/1-M.jpg',
    });
  });

  it('reports not found, and never throws when Open Library fails', async () => {
    fetchMock.mockReturnValueOnce(json({}));
    expect((await make().lookupIsbn('9780141187761')).found).toBe(false);
    fetchMock.mockRejectedValueOnce(new Error('ECONNRESET'));
    expect((await make().lookupIsbn('9780141187761')).found).toBe(false);
  });

  it('finds a cover by title when the ISBN has none, null when there is none, undefined when it cannot ask', async () => {
    fetchMock.mockReturnValueOnce(json({})).mockReturnValueOnce(json({ docs: [{ cover_i: 42 }] }));
    expect(await make().findCover('9780141187761', 'Animal Farm', 'George Orwell')).toBe(
      'https://covers.openlibrary.org/b/id/42-M.jpg',
    );
    expect(fetchMock.mock.calls[1][0]).toContain('title=Animal+Farm');
    expect(fetchMock.mock.calls[1][0]).toContain('author=George+Orwell');

    fetchMock.mockReturnValueOnce(json({ docs: [] }));
    expect(await make().findCover(undefined, 'Unknown')).toBeNull();

    fetchMock.mockReturnValueOnce(json({ error: 'busy' }, 503));
    expect(await make().findCover(undefined, 'Unknown')).toBeUndefined();
  });

  it('makes no requests when turned off', async () => {
    const service = make('false');
    expect((await service.lookupIsbn('9780141187761')).found).toBe(false);
    expect(await service.findCover('9780141187761', 'Animal Farm')).toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
