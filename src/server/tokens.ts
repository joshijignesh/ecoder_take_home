import { createHmac, timingSafeEqual } from "node:crypto";

// Exercise-only signing secret. In a real deployment this would come from process.env and be
// rotated; hand-rolling HMAC here (rather than pulling in jsonwebtoken/jose) keeps the token format
// simple enough to read at a glance while still being tamper-evident.
const TOKEN_SECRET = "encodr-take-home-dev-secret";

// A realistic access-token lifetime. It used to be 60s so the silent-refresh path would be exercised
// constantly, but that meant roughly every minute of activity cost an extra 401 + refresh + retry
// round trip on the critical path. The refresh path still runs — just on expiry rather than on a
// timer fast enough to tax every session.
const ACCESS_TOKEN_TTL_MS = 15 * 60_000;
const REFRESH_TOKEN_TTL_MS = 12 * 60 * 60_000;

// Download tickets are single-purpose, scoped to one artifact, and live just long enough for the
// browser to *begin* the transfer — once the response starts streaming, its length doesn't matter.
const DOWNLOAD_TICKET_TTL_MS = 60_000;

type TokenType = "access" | "refresh" | "download";

interface TokenPayload {
  sub: string;
  type: TokenType;
  iat: number;
  exp: number;
  /** Only set on download tickets: the `runId:label` pair the ticket is valid for. */
  scope?: string;
}

function encode(payload: TokenPayload): string {
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const signature = createHmac("sha256", TOKEN_SECRET).update(body).digest("base64url");
  return `${body}.${signature}`;
}

function decode(token: string, expectedType: TokenType): TokenPayload | null {
  const [body, signature] = token.split(".");
  if (!body || !signature) return null;

  const expectedSignature = createHmac("sha256", TOKEN_SECRET).update(body).digest("base64url");
  const provided = Buffer.from(signature);
  const expected = Buffer.from(expectedSignature);
  if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) return null;

  let payload: TokenPayload;
  try {
    payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  } catch {
    return null;
  }

  if (payload.type !== expectedType) return null;
  if (typeof payload.exp !== "number" || payload.exp < Date.now()) return null;
  return payload;
}

export function mintAccessToken(userId: string, now: number = Date.now()): string {
  return encode({ sub: userId, type: "access", iat: now, exp: now + ACCESS_TOKEN_TTL_MS });
}

export function mintRefreshToken(userId: string, now: number = Date.now()): string {
  return encode({ sub: userId, type: "refresh", iat: now, exp: now + REFRESH_TOKEN_TTL_MS });
}

export function verifyAccessToken(token: string): string | null {
  return decode(token, "access")?.sub ?? null;
}

export function verifyRefreshToken(token: string): string | null {
  return decode(token, "refresh")?.sub ?? null;
}

/**
 * Mints a ticket authorizing exactly one artifact download. This exists so the browser can fetch the
 * file by plain navigation (streaming it straight to disk) instead of us pulling it through `fetch`
 * just to attach an Authorization header — which forced the whole file into memory as a Blob first.
 */
export function mintDownloadTicket(
  userId: string,
  runId: string,
  label: string,
  now: number = Date.now(),
): string {
  return encode({
    sub: userId,
    type: "download",
    iat: now,
    exp: now + DOWNLOAD_TICKET_TTL_MS,
    scope: `${runId}:${label}`,
  });
}

/** Verifies a download ticket against the artifact it must be scoped to. */
export function verifyDownloadTicket(token: string, runId: string, label: string): string | null {
  const payload = decode(token, "download");
  if (!payload || payload.scope !== `${runId}:${label}`) return null;
  return payload.sub;
}
