import { describe, expect, it } from 'vitest';
import { parseCsv } from '../../lib/csv';
import { parseIsbnList, rowsFromCsv, rowsFromLookup, splitAuthors, templateCsv, toImportRows } from './importRows';

describe('parseCsv', () => {
  it('reads quoted fields with commas, quotes and line breaks, and drops a BOM and blank lines', () => {
    const text = '\uFEFFTitle,Authors\r\n"Tolkien, J.R.R.","Say ""hi"""\r\n\r\n"Two\nlines",x\n';
    expect(parseCsv(text)).toEqual([
      ['Title', 'Authors'],
      ['Tolkien, J.R.R.', 'Say "hi"'],
      ['Two\nlines', 'x'],
    ]);
  });

  it('reads semicolon-separated files', () => {
    expect(parseCsv('Title;Copies\nDune;2')).toEqual([
      ['Title', 'Copies'],
      ['Dune', '2'],
    ]);
  });
});

describe('import rows', () => {
  it('splits ISBN lists on lines, commas and spaces, without repeats', () => {
    expect(parseIsbnList('978-0-14-118776-1\n9780141187761, 0306406152  0306406152')).toEqual([
      '978-0-14-118776-1',
      '0306406152',
    ]);
  });

  it('splits authors on ; & and "and", but not on commas', () => {
    expect(splitAuthors('Tolkien, J.R.R.; Christopher Tolkien')).toEqual(['Tolkien, J.R.R.', 'Christopher Tolkien']);
    expect(splitAuthors('Ann & Bob and Cy')).toEqual(['Ann', 'Bob', 'Cy']);
  });

  it('maps spreadsheet columns by name or alias, in any order, and checks each row', () => {
    const csv = [
      'Qty,Book Title,Author,ISBN13,Category,Published,Price,Location',
      '3,Dune,Frank Herbert,978-0-441-17271-9,Science Fiction,August 1965,"₹1,200.50",F1-RB-S1',
      ',No copies given,,,,,,',
      '2,,Someone,,,,,',
      '99,Too many,,,,,,',
      '1,Bad ISBN,,12345,,,,',
    ].join('\n');
    const { rows, error } = rowsFromCsv(csv, 4);
    expect(error).toBeUndefined();
    expect(rows[0]).toMatchObject({
      title: 'Dune',
      authors: ['Frank Herbert'],
      isbn: '978-0-441-17271-9',
      category: 'Science Fiction',
      publicationYear: 1965,
      replacementCost: 1200.5,
      copies: 3,
      shelfCode: 'F1-RB-S1',
      issue: undefined,
    });
    expect(rows[1].copies).toBe(4);
    expect(rows[2].issue).toBe('Add a title.');
    expect(rows[3].issue).toMatch(/1 to 50/);
    expect(rows[4].issue).toMatch(/10 or 13 digits/);
  });

  it('explains a file it cannot use', () => {
    expect(rowsFromCsv('Title\n', 1).error).toMatch(/no rows/);
    expect(rowsFromCsv('Name,Count\nX,1', 1).rows).toHaveLength(1); // "name" is a Title alias
    expect(rowsFromCsv('Foo,Bar\n1,2', 1).error).toMatch(/"Title" or an "ISBN"/);
  });

  it('reads its own template back', () => {
    const { rows, error } = rowsFromCsv(templateCsv(), 1);
    expect(error).toBeUndefined();
    expect(rows.map((r) => r.title)).toEqual(['Animal Farm', 'A Book Without an ISBN']);
    expect(rows[1].authors).toEqual(['First Author', 'Second Author']);
    expect(rows.every((r) => !r.issue)).toBe(true);
  });

  it('turns lookups into rows, flagging books already held and ones not found', () => {
    const rows = rowsFromLookup(
      [
        { isbn: '9780141187761', found: true, title: 'Animal Farm', authors: ['George Orwell'], existingBookId: 'b1' },
        { isbn: '9780306406157', found: false, authors: [] },
      ],
      2,
    );
    expect(rows[0]).toMatchObject({ title: 'Animal Farm', copies: 2, note: expect.stringMatching(/only copies/) });
    expect(rows[1]).toMatchObject({ title: '', issue: 'Add a title.', note: expect.stringMatching(/Not found/) });
  });

  it('sends rows without preview-only fields, using the default shelf where none is given', () => {
    const [a, b] = rowsFromCsv('Title,Shelf\nA,F1-RA-S1\nB,', 1).rows;
    expect(toImportRows([a, b], 'F1-RC-S2')).toEqual([
      expect.objectContaining({ title: 'A', shelfCode: 'F1-RA-S1' }),
      expect.objectContaining({ title: 'B', shelfCode: 'F1-RC-S2' }),
    ]);
    expect(Object.keys(toImportRows([a], '')[0])).not.toContain('key');
  });
});
