import { loginSchema } from "@/features/auth/schemas";
import { authenticate, issueTokens } from "@/server/auth";
import { error, json, validationError } from "@/server/http";

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const parsed = loginSchema.safeParse(body);
  if (!parsed.success) return validationError(parsed.error);

  const user = authenticate(parsed.data.email, parsed.data.password);
  if (!user) return error(401, "Invalid email or password");

  const { accessToken, refreshToken } = issueTokens(user.id);
  return json({ accessToken, refreshToken, user });
}
