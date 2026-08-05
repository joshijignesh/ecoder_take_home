// Single source of truth for auth tokens on the client.
// Kept outside React so the bare `apiFetch` wrapper and the auth context can share it without
// a circular import, and so concurrent requests read the same token.
//
// localStorage is read once, synchronously, when this module first loads in the browser — not from
// an effect. Hydrating in an effect meant the auth gate rendered a "Loading…" pass, committed, ran
// the effect, set state, and only *then* mounted the page, so no data request could start until two
// render passes after hydration. Reading at module scope collapses that to a single pass.

const ACCESS_KEY = "encodr.accessToken";
const REFRESH_KEY = "encodr.refreshToken";
const USER_KEY = "encodr.user";

let accessToken: string | null = null;
let refreshToken: string | null = null;

function isBrowser() {
  return typeof window !== "undefined";
}

/** Auth state as React consumes it, via `useSyncExternalStore`. */
export interface AuthSnapshot {
  user: unknown | null;
  /** Storage has been read — safe to make auth decisions (avoids a first-paint flicker). */
  ready: boolean;
}

// Referentially stable per change, as useSyncExternalStore requires: a new object is created only
// when the state actually changes, never on each read.
const SERVER_SNAPSHOT: AuthSnapshot = { user: null, ready: false };
let snapshot: AuthSnapshot = SERVER_SNAPSHOT;

const listeners = new Set<() => void>();

function publish(next: AuthSnapshot) {
  snapshot = next;
  for (const listener of listeners) listener();
}

function readStoredUser(): unknown | null {
  const raw = window.localStorage.getItem(USER_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

if (isBrowser()) {
  accessToken = window.localStorage.getItem(ACCESS_KEY);
  refreshToken = window.localStorage.getItem(REFRESH_KEY);
  snapshot = { user: readStoredUser(), ready: true };
}

export function subscribeAuth(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getAuthSnapshot(): AuthSnapshot {
  return snapshot;
}

/** During SSR/hydration there is no storage — React re-reads the client snapshot right after. */
export function getServerAuthSnapshot(): AuthSnapshot {
  return SERVER_SNAPSHOT;
}

export function getAccessToken() {
  return accessToken;
}

export function getRefreshToken() {
  return refreshToken;
}

export function setTokens(tokens: { accessToken: string; refreshToken?: string }) {
  accessToken = tokens.accessToken;
  if (isBrowser()) window.localStorage.setItem(ACCESS_KEY, tokens.accessToken);
  if (tokens.refreshToken) {
    refreshToken = tokens.refreshToken;
    if (isBrowser()) window.localStorage.setItem(REFRESH_KEY, tokens.refreshToken);
  }
}

export function setStoredUser(user: unknown) {
  if (isBrowser()) window.localStorage.setItem(USER_KEY, JSON.stringify(user));
  publish({ user, ready: true });
}

export function getStoredUser<T>(): T | null {
  return snapshot.user as T | null;
}

export function clearTokens() {
  accessToken = null;
  refreshToken = null;
  if (isBrowser()) {
    window.localStorage.removeItem(ACCESS_KEY);
    window.localStorage.removeItem(REFRESH_KEY);
    window.localStorage.removeItem(USER_KEY);
  }
  publish({ user: null, ready: snapshot.ready });
}
