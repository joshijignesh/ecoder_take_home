"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import type { User } from "@/types";
import { AUTH_LOGOUT_EVENT, publicPost } from "@/services/api";
import { endpoints } from "@/services/endpoints";
import {
  clearTokens,
  getAuthSnapshot,
  getServerAuthSnapshot,
  setStoredUser,
  setTokens,
  subscribeAuth,
} from "@/lib/token-store";

interface AuthContextValue {
  user: User | null;
  /** Hydration finished — safe to make auth decisions (avoids first-paint flicker). */
  ready: boolean;
  login: (email: string, password: string) => Promise<void>;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const router = useRouter();

  // Subscribed to the token store rather than mirrored into local state behind a hydration effect.
  // The store reads localStorage at module load, so the client's first render already knows whether
  // there's a session — the app mounts (and starts fetching) a full render pass earlier.
  const snapshot = useSyncExternalStore(subscribeAuth, getAuthSnapshot, getServerAuthSnapshot);
  const user = snapshot.user as User | null;
  const ready = snapshot.ready;

  const logout = useCallback(() => {
    clearTokens();
    router.replace("/signin");
  }, [router]);

  // If apiFetch can't recover auth it dispatches AUTH_LOGOUT_EVENT — react globally.
  useEffect(() => {
    const handler = () => logout();
    window.addEventListener(AUTH_LOGOUT_EVENT, handler);
    return () => window.removeEventListener(AUTH_LOGOUT_EVENT, handler);
  }, [logout]);

  const login = useCallback(async (email: string, password: string) => {
    // Uses publicPost (not the authenticated `api` client) — login has no token to attach, and a
    // wrong-password 401 here must surface as a credentials error, not trigger a refresh attempt.
    const data = await publicPost<{ accessToken: string; refreshToken: string; user: User }>(
      endpoints.login,
      { email, password },
    );
    setTokens({ accessToken: data.accessToken, refreshToken: data.refreshToken });
    setStoredUser(data.user);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({ user, ready, login, logout }),
    [user, ready, login, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within <AuthProvider>");
  return ctx;
}
