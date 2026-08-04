import { refreshSchema } from "@/features/auth/schemas";
import { issueAccessToken, verifyRefreshToken } from "@/server/auth";
import { error, json, validationError } from "@/server/http";

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const parsed = refreshSchema.safeParse(body);
  if (!parsed.success) return validationError(parsed.error);

  const userId = verifyRefreshToken(parsed.data.refreshToken);
  if (!userId) return error(401, "Invalid or expired refresh token");

  return json({ accessToken: issueAccessToken(userId) });
}
