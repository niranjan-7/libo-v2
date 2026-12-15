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
    expect(normalizeCardNumber('7K3QD-X9M2')).toBeNull(); // too short
    expect(normalizeCardNumber('7K3QD-X9M2AB')).toBeNull(); // too long
    expect(normalizeCardNumber('7K3QD-X9M2U')).toBeNull(); // U is not in the alphabet
    expect(normalizeCardNumber("' OR 1=1 --")).toBeNull();
  });
});
