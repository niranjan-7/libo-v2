import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { queryClient } from '../lib/queryClient';
import {
  UserDto,
  OrgRole,
  OrganizationDetailsResponse,
  LibraryDto,
  CreateOrganizationRequest,
  CreateLibraryRequest,
  InviteMemberRequest,
  UserLibraryMembershipDto,
} from '@library/contracts';
import { api, SESSION_CHANGED_EVENT } from '../api/client';
import { ApiError, RECONNECTED_EVENT } from '../api/network';
import { clearSavedCards } from '../components/library-card/savedCards';
import { setErrorContext } from '../lib/errorReporter';
import { setDisplayTimeZone } from '../lib/dates';

interface AuthContextType {
  user: UserDto | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  error: string | null;
  /**
   * Set when the session couldn't be checked because the server was unreachable or failing
   * (not because the user is signed out). The session is kept and checked again on reconnect.
   */
  connectionError: string | null;
  retryConnection: () => Promise<void>;
  organizations: OrganizationDetailsResponse[];
  currentOrg: OrganizationDetailsResponse | null;
  currentLibrary: LibraryDto | null;
  currentRole: OrgRole | null;
  myLibraries: UserLibraryMembershipDto[];
  activeLibrary: UserLibraryMembershipDto | null;
  isReaderOnly: boolean;
  /** An owner or admin who has to set up two-step sign-in before anything else */
  mustSetUpTwoFactor: boolean;
  /** Resolves to a challenge when a code is needed too (see loginCode), or null once signed in. */
  login: (email: string, password: string) => Promise<string | null>;
  loginCode: (challenge: string, code: string) => Promise<void>;
  register: (email: string, password: string, displayName: string) => Promise<void>;
  logout: () => Promise<void>;
  selectOrganization: (orgId: string) => void;
  selectLibrary: (libraryId: string) => void;
  selectActiveLibrary: (libraryId: string) => void;
  refreshData: () => Promise<void>;
  createOrganization: (data: CreateOrganizationRequest) => Promise<OrganizationDetailsResponse>;
  createLibrary: (data: CreateLibraryRequest) => Promise<LibraryDto>;
  inviteMember: (data: InviteMemberRequest) => Promise<{ invitationId: string; email: string; token: string }>;
  acceptInvite: (token: string) => Promise<void>;
  clearError: () => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<UserDto | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [organizations, setOrganizations] = useState<OrganizationDetailsResponse[]>([]);
  const [myLibraries, setMyLibraries] = useState<UserLibraryMembershipDto[]>([]);
  const [selectedOrgId, setSelectedOrgId] = useState<string | null>(() => localStorage.getItem('active_org_id'));
  const [selectedLibId, setSelectedLibId] = useState<string | null>(() => localStorage.getItem('active_lib_id'));

  const [mustSetUpTwoFactor, setMustSetUpTwoFactor] = useState(false);

  const clearError = () => setError(null);

  const refreshData = useCallback(async () => {
    try {
      const meResponse = await api.auth.getMe();
      setMustSetUpTwoFactor(meResponse.mustSetUpTwoFactor);
      if (meResponse.mustSetUpTwoFactor) {
        // The API refuses everything else until then.
        setUser(meResponse.user);
        setConnectionError(null);
        return;
      }
      const orgsList = await api.organizations.getAll();

      let myLibsList: UserLibraryMembershipDto[] = [];
      try {
        myLibsList = await api.libraries.getMyLibraries();
      } catch {
        myLibsList = [];
      }
      // All at once: signed in with no libraries yet looks like having no access to the open page.
      setUser(meResponse.user);
      setOrganizations(orgsList);
      setMyLibraries(myLibsList);
      setConnectionError(null);

      if (myLibsList.length > 0) {
        // If reader or staff has active libraries, ensure active selection
        const foundActiveLib = myLibsList.find((l) => l.libraryId === selectedLibId) || myLibsList[0];
        setSelectedLibId(foundActiveLib.libraryId);
        setSelectedOrgId(foundActiveLib.organizationId);
        localStorage.setItem('active_lib_id', foundActiveLib.libraryId);
        localStorage.setItem('active_org_id', foundActiveLib.organizationId);
      } else if (orgsList.length > 0) {
        // Select either previously selected org or the first org
        const foundOrg = orgsList.find((o) => o.organization.organizationId === selectedOrgId) || orgsList[0];
        setSelectedOrgId(foundOrg.organization.organizationId);
        localStorage.setItem('active_org_id', foundOrg.organization.organizationId);

        // Select either previously selected library or first library of this org
        if (foundOrg.libraries.length > 0) {
          const foundLib = foundOrg.libraries.find((l) => l.libraryId === selectedLibId) || foundOrg.libraries[0];
          setSelectedLibId(foundLib.libraryId);
          localStorage.setItem('active_lib_id', foundLib.libraryId);
        } else {
          setSelectedLibId(null);
          localStorage.removeItem('active_lib_id');
        }
      } else {
        setSelectedOrgId(null);
        setSelectedLibId(null);
        localStorage.removeItem('active_org_id');
        localStorage.removeItem('active_lib_id');
      }
    } catch (err) {
      // An outage or server error is not a sign-out: keep everything and try again on reconnect.
      const signedOut = !(err instanceof ApiError) || (err.kind === 'http' && (err.status ?? 0) < 500);
      if (!signedOut) {
        setConnectionError((err as Error).message);
        return;
      }
      setConnectionError(null);
      // User is not authenticated or session expired
      clearSavedCards();
      queryClient.clear();
      setUser(null);
      setOrganizations([]);
      setMyLibraries([]);
      setSelectedOrgId(null);
      setSelectedLibId(null);
      localStorage.removeItem('active_org_id');
      localStorage.removeItem('active_lib_id');
    } finally {
      setIsLoading(false);
    }
  }, [selectedOrgId, selectedLibId]);

  useEffect(() => {
    refreshData();
  }, []);

  // Another device signed this one out, or this user has just become an admin.
  const signedIn = useRef(false);
  signedIn.current = !!user;
  useEffect(() => {
    const onChange = async () => {
      if (!signedIn.current) return;
      signedIn.current = false; // one check, however many requests were refused
      await refreshData();
    };
    window.addEventListener(SESSION_CHANGED_EVENT, onChange);
    return () => window.removeEventListener(SESSION_CHANGED_EVENT, onChange);
  }, [refreshData]);

  // If the first session check failed on the connection, finish signing in once the server is back.
  useEffect(() => {
    if (!connectionError) return;
    const onReconnected = () => void refreshData();
    window.addEventListener(RECONNECTED_EVENT, onReconnected);
    return () => window.removeEventListener(RECONNECTED_EVENT, onReconnected);
  }, [connectionError, refreshData]);

  const login = async (email: string, password: string) => {
    setError(null);
    try {
      const answer = await api.auth.login({ email, password });
      if ('challenge' in answer) return answer.challenge;
      // Only once accepted: the loading screen replaces the form, which would lose what was typed.
      setIsLoading(true);
      await refreshData();
      return null;
    } catch (err: any) {
      setError(err.message || 'Login failed');
      throw err;
    } finally {
      setIsLoading(false);
    }
  };

  const loginCode = async (challenge: string, code: string) => {
    setError(null);
    await api.auth.loginCode(challenge, code);
    setIsLoading(true);
    await refreshData();
  };

  const register = async (email: string, password: string, displayName: string) => {
    setError(null);
    try {
      await api.auth.register({ email, password, displayName });
      setIsLoading(true);
      await refreshData();
    } catch (err: any) {
      setError(err.message || 'Registration failed');
      throw err;
    } finally {
      setIsLoading(false);
    }
  };

  const logout = async () => {
    setIsLoading(true);
    try {
      await api.auth.logout();
    } finally {
      setUser(null);
      setOrganizations([]);
      setMyLibraries([]);
      setSelectedOrgId(null);
      setSelectedLibId(null);
      // Nothing cached for this account may show to the next one.
      queryClient.clear();
      clearSavedCards();
      setIsLoading(false);
    }
  };

  const selectOrganization = (orgId: string) => {
    const org = organizations.find((o) => o.organization.organizationId === orgId);
    if (!org) return;

    setSelectedOrgId(orgId);
    localStorage.setItem('active_org_id', orgId);

    // Pick first library from the newly selected org
    if (org.libraries.length > 0) {
      setSelectedLibId(org.libraries[0].libraryId);
      localStorage.setItem('active_lib_id', org.libraries[0].libraryId);
    } else {
      setSelectedLibId(null);
      localStorage.removeItem('active_lib_id');
    }
  };

  const selectLibrary = (libraryId: string) => {
    setSelectedLibId(libraryId);
    localStorage.setItem('active_lib_id', libraryId);
  };

  const selectActiveLibrary = (libraryId: string) => {
    // 1. Check in myLibraries (reader/librarian memberships)
    const lib = myLibraries.find((l) => l.libraryId === libraryId);
    if (lib) {
      setSelectedOrgId(lib.organizationId);
      setSelectedLibId(lib.libraryId);
      localStorage.setItem('active_org_id', lib.organizationId);
      localStorage.setItem('active_lib_id', lib.libraryId);
      return;
    }

    // 2. Check in organizations (Owner/Admin of the organization owning this library)
    for (const org of organizations) {
      const match = org.libraries.find((l) => l.libraryId === libraryId);
      if (match) {
        setSelectedOrgId(org.organization.organizationId);
        setSelectedLibId(match.libraryId);
        localStorage.setItem('active_org_id', org.organization.organizationId);
        localStorage.setItem('active_lib_id', match.libraryId);
        return;
      }
    }

    // 3. Fallback: just set library ID
    setSelectedLibId(libraryId);
    localStorage.setItem('active_lib_id', libraryId);
  };

  const createOrganization = async (data: CreateOrganizationRequest): Promise<OrganizationDetailsResponse> => {
    setError(null);
    try {
      const created = await api.organizations.create(data);
      await refreshData();
      selectOrganization(created.organization.organizationId);
      return created;
    } catch (err: any) {
      setError(err.message || 'Failed to create organization');
      throw err;
    }
  };

  const createLibrary = async (data: CreateLibraryRequest): Promise<LibraryDto> => {
    if (!selectedOrgId) throw new Error('No organization selected');
    setError(null);
    try {
      const created = await api.organizations.createLibrary(selectedOrgId, data);
      await refreshData();
      selectLibrary(created.libraryId);
      return created;
    } catch (err: any) {
      setError(err.message || 'Failed to create library');
      throw err;
    }
  };

  const inviteMember = async (data: InviteMemberRequest) => {
    if (!selectedOrgId) throw new Error('No organization selected');
    setError(null);
    try {
      return await api.organizations.inviteMember(selectedOrgId, data);
    } catch (err: any) {
      setError(err.message || 'Failed to invite member');
      throw err;
    }
  };

  const acceptInvite = async (token: string) => {
    setError(null);
    try {
      const res = await api.organizations.acceptInvite({ token });
      await refreshData();
      selectOrganization(res.organizationId);
    } catch (err: any) {
      setError(err.message || 'Failed to accept invitation');
      throw err;
    }
  };

  // Match organization by selectedLibId, or by selectedOrgId
  const currentOrg =
    (selectedLibId
      ? organizations.find((o) => o.libraries.some((l) => l.libraryId === selectedLibId))
      : null) ||
    organizations.find((o) => o.organization.organizationId === selectedOrgId) ||
    organizations[0] ||
    null;

  const currentLibrary =
    currentOrg?.libraries.find((l) => l.libraryId === selectedLibId) ||
    currentOrg?.libraries[0] ||
    null;
  // Crash reports say which organization and library were open.
  setErrorContext({
    organizationId: currentOrg?.organization.organizationId,
    libraryId: currentLibrary?.libraryId,
  });
  // Dates on every screen follow the open library's time zone. Set during render
  // so the library's pages already format with it on their first render.
  setDisplayTimeZone(currentLibrary?.timezone);

  const currentRole = currentOrg?.role || null;

  const activeLibrary =
    myLibraries.find((l) => l.libraryId === selectedLibId) ||
    (currentOrg && currentLibrary
      ? {
          libraryId: currentLibrary.libraryId,
          libraryName: currentLibrary.name,
          librarySlug: currentLibrary.slug,
          organizationId: currentOrg.organization.organizationId,
          organizationName: currentOrg.organization.name,
          organizationSlug: currentOrg.organization.slug,
          role: (currentRole === OrgRole.OWNER
            ? 'OWNER'
            : currentRole === OrgRole.ADMIN
            ? 'ADMIN'
            : 'READER') as 'OWNER' | 'ADMIN' | 'LIBRARIAN' | 'READER',
          customRole: null,
          permissions: [],
          status: 'ACTIVE' as const,
          joinedAt: new Date().toISOString(),
        }
      : null) ||
    myLibraries[0] ||
    null;

  const isReaderOnly =
    (organizations.length > 0 && organizations.every((o) => o.role === OrgRole.MEMBER)) ||
    (organizations.length === 0 && myLibraries.length > 0) ||
    (organizations.length === 0 && myLibraries.length === 0);

  return (
    <AuthContext.Provider
      value={{
        user,
        isAuthenticated: !!user,
        isLoading,
        error,
        connectionError,
        retryConnection: refreshData,
        organizations,
        currentOrg,
        currentLibrary,
        currentRole,
        myLibraries,
        activeLibrary,
        isReaderOnly,
        mustSetUpTwoFactor,
        login,
        loginCode,
        register,
        logout,
        selectOrganization,
        selectLibrary,
        selectActiveLibrary,
        refreshData,
        createOrganization,
        createLibrary,
        inviteMember,
        acceptInvite,
        clearError,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
