import { normalizeCardNumber } from './library-card.service';

describe('normalizeCardNumber', () => {
  it('keeps a well-formed card number', () => {
    expect(normalizeCardNumber('7K3QD-X9M2A')).toBe('7K3QD-X9M2A');
  });

  it('accepts what scanners and people type: lower case, spaces, no dash', () => {
    expect(normalizeCardNumber('7k3qdx9m2a')).toBe('7K3QD-X9M2A');
    expect(normalizeCardNumber(' 7K3QD X9M2A ')).toBe('7K3QD-X9M2A');
  });

  it('reads look-alike letters as the digits they are mistaken for', () => {
    expect(normalizeCardNumber('7K3QD-X9M2O')).toBe('7K3QD-X9M20');
    expect(normalizeCardNumber('IK3QD-X9MLA')).toBe('1K3QD-X9M1A');
  });

  it('rejects anything that cannot be a card number', () => {
    expect(normalizeCardNumber('')).toBeNull();
    expect(normalizeCardNumber('123')).toBeNull(); // too short
    expect(normalizeCardNumber('1'.repeat(21))).toBeNull(); // too long
    expect(normalizeCardNumber('NODIGITS-X')).toBeNull();
    expect(normalizeCardNumber("' OR 1=1 --")).toBeNull();
  });

  it("keeps the numbers on a library's own older cards", () => {
    expect(normalizeCardNumber(' lib-00123 ')).toBe('LIB-00123');
    expect(normalizeCardNumber('20 0451')).toBe('200451');
  });
});
