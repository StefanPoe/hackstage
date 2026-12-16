import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { AuthUser, LoginPayload } from "../types/contracts";
import {
  AUTH_UNAUTHORIZED_EVENT,
  clearAuthToken,
  fetchCurrentUser,
  getAuthToken,
  loginWithPassword,
} from "../lib/auth";

export interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  authRequired: boolean;
  isSponsor: boolean;
  hasToken: boolean;
  login: (payload: LoginPayload) => Promise<AuthUser>;
  logout: () => Promise<void>;
  refreshAuth: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [authRequired, setAuthRequired] = useState(false);
  const [hasToken, setHasToken] = useState(() => Boolean(getAuthToken()));

  const refreshAuth = useCallback(async () => {
    setLoading(true);
    try {
      const result = await fetchCurrentUser();
      if (result.status === "authenticated") {
        setUser(result.user);
        setAuthRequired(false);
        setHasToken(Boolean(getAuthToken()));
      } else if (result.status === "unauthenticated") {
        setUser(null);
        setAuthRequired(true);
        setHasToken(false);
      } else {
        setUser(null);
        setAuthRequired(false);
        setHasToken(Boolean(getAuthToken()));
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshAuth();
  }, [refreshAuth]);

  useEffect(() => {
    const onUnauthorized = () => {
      setUser(null);
      setHasToken(false);
      setAuthRequired(true);
    };
    window.addEventListener(AUTH_UNAUTHORIZED_EVENT, onUnauthorized);
    return () => {
      window.removeEventListener(AUTH_UNAUTHORIZED_EVENT, onUnauthorized);
    };
  }, []);

  const login = useCallback(async (payload: LoginPayload): Promise<AuthUser> => {
    const res = await loginWithPassword(payload);
    setUser(res.user);
    setAuthRequired(false);
    setHasToken(true);
    return res.user;
  }, []);

  const logout = useCallback(async () => {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => undefined);
    clearAuthToken();
    setUser(null);
    setHasToken(false);
    const result = await fetchCurrentUser();
    if (result.status === "unauthenticated") {
      setAuthRequired(true);
    } else if (result.status === "authenticated") {
      setUser(result.user);
      setAuthRequired(false);
    } else {
      setAuthRequired(false);
    }
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      loading,
      authRequired,
      isSponsor: user?.role === "sponsor",
      hasToken,
      login,
      logout,
      refreshAuth,
    }),
    [user, loading, authRequired, hasToken, login, logout, refreshAuth],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return ctx;
}
