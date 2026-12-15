import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { OrgRole } from '@library/contracts';
import { ToastProvider } from '../components/ui/Toast';
import { LibraryLayout, RequireSection } from './LibraryRoutes';

// A reader who belongs to library "lib-1" only, with lib-1 already selected.
const selectActiveLibrary = vi.fn();
vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({
    organizations: [
      {
        organization: { organizationId: 'org-1', name: 'Org', slug: 'org', status: 'ACTIVE', createdAt: '' },
        role: OrgRole.MEMBER,
        libraries: [{ libraryId: 'lib-1', name: 'Branch One', slug: 'one', timezone: 'UTC', status: 'ACTIVE', createdAt: '' }],
      },
    ],
    myLibraries: [
      { libraryId: 'lib-1', libraryName: 'Branch One', librarySlug: 'one', organizationId: 'org-1', role: 'READER' },
    ],
    currentOrg: null,
    currentLibrary: null,
    currentRole: OrgRole.MEMBER,
    activeLibrary: { libraryId: 'lib-1', libraryName: 'Branch One', librarySlug: 'one', organizationId: 'org-1', role: 'READER' },
    isReaderOnly: true,
    selectActiveLibrary,
  }),
}));

const Where = () => <div data-testid="where">{useLocation().pathname}</div>;

function renderAt(path: string) {
  render(
    <ToastProvider>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/libraries" element={<Where />} />
          <Route path="/l/:libraryId" element={<LibraryLayout />}>
            <Route path="catalog" element={<Where />} />
            <Route
              path="inventory"
              element={
                <RequireSection section="inventory">
                  <div>inventory page</div>
                </RequireSection>
              }
            />
          </Route>
        </Routes>
      </MemoryRouter>
    </ToastProvider>,
  );
}

describe('library routes', () => {
  afterEach(cleanup);

  it('opens a library the user belongs to', () => {
    renderAt('/l/lib-1/catalog');
    expect(screen.getByTestId('where').textContent).toBe('/l/lib-1/catalog');
  });

  it("sends the user back to their libraries for a library they can't access", () => {
    renderAt('/l/someone-elses-library/catalog');
    expect(screen.getByTestId('where').textContent).toBe('/libraries');
  });

  it('redirects a reader away from a staff-only section to the catalog', () => {
    renderAt('/l/lib-1/inventory');
    expect(screen.queryByText('inventory page')).toBeNull();
    expect(screen.getByTestId('where').textContent).toBe('/l/lib-1/catalog');
  });
});
