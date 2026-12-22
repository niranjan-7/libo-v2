import React, { useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { contrastWithWhite, LibraryBrandingDto, LibraryCardDto, MAX_LOGO_LENGTH, MIN_CONTRAST } from '@library/contracts';
import { ImagePlus, Paintbrush } from 'lucide-react';
import { api } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { LibraryCardFace } from '../library-card/LibraryCardFace';
import { libraryCardKey } from '../library-card/savedCards';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { FormField, TextInput } from '../ui/Input';
import { LoadingState } from '../ui/StateIndicators';
import { Switch } from '../ui/Switch';
import { useToast } from '../ui/Toast';
import { brandingKey, useBranding } from './useBranding';

const DEFAULT_ACCENT = '#235640';

/** Redraws a picture as a small PNG, keeping see-through parts. */
async function shrinkLogo(file: Blob): Promise<string> {
  const picture = await createImageBitmap(file).catch(() => {
    throw new Error("That file isn't a picture this browser can read.");
  });
  for (const side of [256, 160, 96, 64]) {
    const scale = Math.min(1, side / Math.max(picture.width, picture.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(picture.width * scale));
    canvas.height = Math.max(1, Math.round(picture.height * scale));
    canvas.getContext('2d')!.drawImage(picture, 0, 0, canvas.width, canvas.height);
    const url = canvas.toDataURL('image/png');
    if (url.length <= MAX_LOGO_LENGTH) return url;
  }
  throw new Error("That picture couldn't be made small enough. Try a simpler one.");
}

/** Branch settings: display name, colour and logo, shown on a sample card before saving. */
export const BrandingCard: React.FC = () => {
  const { currentOrg, currentLibrary } = useAuth();
  const orgId = currentOrg?.organization.organizationId;
  const libraryId = currentLibrary?.libraryId;
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);
  const saved = useBranding();
  const [form, setForm] = useState<LibraryBrandingDto | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (saved) setForm(saved);
  }, [saved]);
  const save = useMutation({
    mutationFn: (body: LibraryBrandingDto) => api.branding.save(orgId!, libraryId!, body),
    onSuccess: (branding) => {
      queryClient.setQueryData(brandingKey(orgId, libraryId), branding);
      void queryClient.invalidateQueries({ queryKey: libraryCardKey(orgId, libraryId) });
      showToast('Branding saved.', 'success');
    },
  });
  if (!form) return <LoadingState message="Loading branding..." />;
  const set = (change: Partial<LibraryBrandingDto>) => setForm({ ...form, ...change });
  const readable = !form.accent || contrastWithWhite(form.accent) >= MIN_CONTRAST;
  const problem = !readable
    ? "White text can't be read on this colour. Choose a darker one."
    : error || (save.error as Error | null)?.message;
  const sample: LibraryCardDto = {
    cardNumber: '00000-00000',
    issuedAt: '2026-01-01T12:00:00Z',
    memberSince: '2026-01-01T12:00:00Z',
    libraryId: libraryId ?? '',
    libraryName: form.displayName?.trim() || currentLibrary?.name || '',
    holderName: 'Sample Reader',
    role: 'READER',
    status: 'ACTIVE',
    branding: form,
  };

  return (
    <Card style={{ padding: '24px' }}>
      <div className="stack-form">
        <div className="card-title-row">
          <Paintbrush size={18} />
          <div>
            <h2>Branding</h2>
            <small>Used in the menu, on library cards, printed labels and self-checkout receipts.</small>
          </div>
        </div>
        <div className="branding-columns">
          <form
            className="stack-form"
            onSubmit={(e) => {
              e.preventDefault();
              save.mutate(form);
            }}
          >
            <FormField label="Display name" hint={`Empty: ${currentLibrary?.name}`} htmlFor="brand-name">
              <TextInput id="brand-name" maxLength={60} value={form.displayName ?? ''} onChange={(e) => set({ displayName: e.target.value || null })} />
            </FormField>
            <Switch
              label="Own colour"
              checked={form.accent !== null}
              onChange={(on) => set({ accent: on ? DEFAULT_ACCENT : null })}
            />
            {form.accent !== null && (
              <FormField label="Colour" htmlFor="brand-colour">
                <input id="brand-colour" type="color" className="colour-input" value={form.accent} onChange={(e) => set({ accent: e.target.value })} />
              </FormField>
            )}
            <div className="row-actions">
              <Button type="button" size="sm" iconLeft={<ImagePlus size={14} />} onClick={() => fileRef.current?.click()}>
                {form.logo ? 'Change logo' : 'Add a logo'}
              </Button>
              {form.logo && (
                <Button type="button" size="sm" variant="ghost" onClick={() => set({ logo: null })}>
                  Remove logo
                </Button>
              )}
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                aria-label="Logo picture"
                className="sr-only"
                tabIndex={-1}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  setError('');
                  if (file) shrinkLogo(file).then((logo) => set({ logo }), (err: Error) => setError(err.message));
                }}
              />
            </div>
            {problem && (
              <p role="alert" className="form-problem">
                {problem}
              </p>
            )}
            <div>
              <Button type="submit" variant="primary" disabled={!readable || save.isPending}>
                {save.isPending ? 'Saving...' : 'Save branding'}
              </Button>
            </div>
          </form>
          <div className="branding-sample">
            <LibraryCardFace card={sample} qrSrc={null} />
          </div>
        </div>
      </div>
    </Card>
  );
};
