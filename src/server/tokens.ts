import { createHmac, timingSafeEqual } from "node:crypto";

// Exercise-only signing secret. In a real deployment this would come from process.env and be
// rotated; hand-rolling HMAC here (rather than pulling in jsonwebtoken/jose) keeps the token format
// simple enough to read at a glance while still being tamper-evident.
const TOKEN_SECRET = "encodr-take-home-dev-secret";

// Short enough that the client's silent-refresh path is actually exercised during normal use.
const ACCESS_TOKEN_TTL_MS = 60_000;
const REFRESH_TOKEN_TTL_MS = 30 * 60_000;

type TokenType = "access" | "refresh";

interface TokenPayload {
  sub: string;
  type: TokenType;
  iat: number;
  exp: number;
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
