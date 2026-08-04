import { describe, expect, it } from "vitest";
import {
  mintAccessToken,
  mintRefreshToken,
  verifyAccessToken,
  verifyRefreshToken,
} from "@/server/tokens";

describe("tokens", () => {
  it("mints an access token that verifies back to the same subject", () => {
    const token = mintAccessToken("u_demo");
    expect(verifyAccessToken(token)).toBe("u_demo");
  });

  it("rejects an access token minted past its ~60s TTL", () => {
    const longAgo = Date.now() - 5 * 60_000;
    const token = mintAccessToken("u_demo", longAgo);
    expect(verifyAccessToken(token)).toBeNull();
  });

  it("won't verify a refresh token as an access token, or vice versa", () => {
    const refresh = mintRefreshToken("u_demo");
    expect(verifyAccessToken(refresh)).toBeNull();

    const access = mintAccessToken("u_demo");
    expect(verifyRefreshToken(access)).toBeNull();
  });

  it("rejects a tampered signature", () => {
    const token = mintAccessToken("u_demo");
    const [body] = token.split(".");
    expect(verifyAccessToken(`${body}.not-a-real-signature`)).toBeNull();
  });

  it("rejects garbage input", () => {
    expect(verifyAccessToken("not-a-token")).toBeNull();
    expect(verifyAccessToken("")).toBeNull();
  });
});
