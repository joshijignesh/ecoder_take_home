import { endpoints } from "@/services/endpoints";
import { clearTokens, getAccessToken, getRefreshToken, setTokens } from "@/lib/token-store";

export class ApiError extends Error {
  status: number;
  /** Field-level errors from a 422, keyed by form field name. */
  fieldErrors?: Record<string, string[]>;
  constructor(status: number, message: string, fieldErrors?: Record<string, string[]>) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.fieldErrors = fieldErrors;
  }
}

/** Fired when auth is unrecoverable. The auth provider listens for this and logs the user out. */
export const AUTH_LOGOUT_EVENT = "encodr:logout";

async function parseError(res: Response): Promise<ApiError> {
  let detail = res.statusText || "Request failed";
  let fieldErrors: Record<string, string[]> | undefined;
  try {
    const body = await res.json();
    if (body?.detail) detail = body.detail;
    if (body?.fieldErrors) {
      fieldErrors = body.fieldErrors;
      detail = "Validation failed";
    }
  } catch {
    /* non-JSON body */
  }
  return new ApiError(res.status, detail, fieldErrors);
}

/** Unauthenticated POST — used for login and for the refresh call itself (no access token yet). */
export async function publicPost<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw await parseError(res);
  return (await res.json()) as T;
}

// Concurrent 401s share this single in-flight refresh instead of each firing their own — otherwise
// N requests failing at once would each trigger a separate POST /api/auth/refresh ("refresh
// stampede"), racing to rotate the token.
let inFlightRefresh: Promise<string> | null = null;

function refreshAccessToken(): Promise<string> {
  if (inFlightRefresh) return inFlightRefresh;

  const refreshToken = getRefreshToken();
  if (!refreshToken) return Promise.reject(new Error("No refresh token"));

  inFlightRefresh = publicPost<{ accessToken: string }>(endpoints.refresh, { refreshToken })
    .then(({ accessToken }) => {
      setTokens({ accessToken });
      return accessToken;
    })
    .finally(() => {
      inFlightRefresh = null;
    });

  return inFlightRefresh;
}

interface RequestOptions {
  method?: string;
  body?: unknown;
  signal?: AbortSignal;
}

function buildRequestInit(options: RequestOptions): RequestInit {
  const headers: Record<string, string> = {};
  const access = getAccessToken();
  if (access) headers["authorization"] = `Bearer ${access}`;
  if (options.body !== undefined) headers["content-type"] = "application/json";

  return {
    method: options.method ?? "GET",
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    signal: options.signal,
  };
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const res = await fetch(path, buildRequestInit(options));

  if (res.status === 401) {
    try {
      await refreshAccessToken();
    } catch {
      clearTokens();
      if (typeof window !== "undefined") window.dispatchEvent(new Event(AUTH_LOGOUT_EVENT));
      throw new ApiError(401, "Session expired");
    }

    const retryRes = await fetch(path, buildRequestInit(options));
    if (!retryRes.ok) throw await parseError(retryRes);
    if (retryRes.status === 204) return undefined as T;
    return (await retryRes.json()) as T;
  }

  if (!res.ok) throw await parseError(res);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

/**
 * Downloads a binary file behind the same bearer-header auth as every other request (with one 401
 * silent-refresh + retry), then saves it via a blob URL. Used for rendition downloads — a plain
 * `<a href download>` can't carry the Authorization header, so we fetch it through the api layer.
 */
export async function downloadFile(path: string, filename: string): Promise<void> {
  let res = await fetch(path, buildRequestInit({}));
  if (res.status === 401) {
    try {
      await refreshAccessToken();
    } catch {
      clearTokens();
      if (typeof window !== "undefined") window.dispatchEvent(new Event(AUTH_LOGOUT_EVENT));
      throw new ApiError(401, "Session expired");
    }
    res = await fetch(path, buildRequestInit({}));
  }
  if (!res.ok) throw await parseError(res);

  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

export const api = {
  get: <T>(path: string, signal?: AbortSignal) => request<T>(path, { signal }),
  post: <T>(path: string, body?: unknown) => request<T>(path, { method: "POST", body }),
};

export { refreshAccessToken };
