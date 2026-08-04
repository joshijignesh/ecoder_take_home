import type { User } from "@/types";
import {
  mintAccessToken,
  mintRefreshToken,
  verifyAccessToken,
  verifyRefreshToken as verifyRefreshTokenValue,
} from "@/server/tokens";

// Mock auth for the exercise — no real identity provider, no database.
const USERS: (User & { password: string })[] = [
  { id: "u_demo", email: "demo@encodr.dev", name: "Demo User", password: "password123" },
];

export function authenticate(email: string, password: string): User | null {
  const user = USERS.find((u) => u.email.toLowerCase() === email.toLowerCase());
  if (!user || user.password !== password) return null;
  const { password: _pw, ...safe } = user;
  return safe;
}

export function findUser(id: string): User | null {
  const user = USERS.find((u) => u.id === id);
  if (!user) return null;
  const { password: _pw, ...safe } = user;
  return safe;
}

export function issueTokens(userId: string): { accessToken: string; refreshToken: string } {
  return { accessToken: mintAccessToken(userId), refreshToken: mintRefreshToken(userId) };
}

export function issueAccessToken(userId: string): string {
  return mintAccessToken(userId);
}

/** Return the authenticated userId from the request's bearer token, or null. */
export function getUserIdFromRequest(req: Request): string | null {
  const header = req.headers.get("authorization");
  if (!header?.startsWith("Bearer ")) return null;
  return verifyAccessToken(header.slice("Bearer ".length));
}

/** Verify a refresh token and return its subject (userId), or null. */
export function verifyRefreshToken(token: string): string | null {
  return verifyRefreshTokenValue(token);
}
