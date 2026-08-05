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
 * Downloads a run artifact by exchanging the bearer token for a short-lived, single-artifact ticket
 * and then letting the browser fetch the URL itself.
 *
 * The obvious implementation — fetch the file through this api layer so the Authorization header
 * comes along, then save the response via `URL.createObjectURL(await res.blob())` — buffers the
 * entire artifact in browser memory before writing a byte, which is hundreds of MB for a video
 * rendition. Handing the browser a pre-authorized URL lets it stream straight to disk (with a real
 * progress UI, resume, and no heap cost), and the server's `content-disposition` names the file.
 */
export async function downloadFile(runId: string, label: string): Promise<void> {
  const { url } = await request<{ url: string }>(endpoints.runDownloadTicket(runId, label), {
    method: "POST",
  });

  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.rel = "noopener";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

export const api = {
  get: <T>(path: string, signal?: AbortSignal) => request<T>(path, { signal }),
  post: <T>(path: string, body?: unknown) => request<T>(path, { method: "POST", body }),
};

export { refreshAccessToken };
