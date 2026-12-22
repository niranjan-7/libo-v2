import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { contrastWithWhite } from '@library/contracts';
import { api } from '../../api/client';
import { withProviders } from '../../test/queryTestUtils';
import { BrandingCard } from './BrandingCard';

vi.mock('../../context/AuthContext', () => ({
  useAuth: () => ({ currentOrg: { organization: { organizationId: 'org' } }, currentLibrary: { libraryId: 'lib', name: 'Branch One' } }),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('BrandingCard', () => {
  it('measures contrast as WCAG does', () => {
    expect(contrastWithWhite('#000000')).toBeCloseTo(21);
    expect(contrastWithWhite('#ffffff')).toBeCloseTo(1);
    expect(contrastWithWhite('#767676')).toBeCloseTo(4.54, 2);
  });

  it("refuses a colour white text can't be read on, and previews the name", async () => {
    vi.spyOn(api.branding, 'get').mockResolvedValue({ displayName: null, accent: null, logo: null });
    const save = vi.spyOn(api.branding, 'save').mockImplementation(async (_o, _l, body) => body);
    render(withProviders(<BrandingCard />));
    fireEvent.change(await screen.findByLabelText('Display name'), { target: { value: 'Town Library' } });
    expect(screen.getByText('Town Library')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Own colour'));
    const button = screen.getByRole('button', { name: 'Save branding' }) as HTMLButtonElement;
    fireEvent.change(screen.getByLabelText('Colour'), { target: { value: '#ffee00' } });
    expect(button.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Colour'), { target: { value: '#003366' } });
    fireEvent.click(button);
    await waitFor(() => expect(save).toHaveBeenCalledWith('org', 'lib', { displayName: 'Town Library', accent: '#003366', logo: null }));
  });
});
