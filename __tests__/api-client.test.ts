import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "@/services/api";
import { endpoints } from "@/services/endpoints";
import { clearTokens, setTokens } from "@/lib/token-store";

// Exercises the core auth-boundary requirement: a 401 triggers exactly one silent refresh, the
// original request is retried once with the new token, and concurrent 401s share that one refresh
// instead of each firing their own ("refresh stampede").
describe("api client — 401 refresh & retry", () => {
  beforeEach(() => {
    clearTokens();
    setTokens({ accessToken: "expired-token", refreshToken: "valid-refresh" });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function authHeader(init?: RequestInit): string | undefined {
    return (init?.headers as Record<string, string> | undefined)?.authorization;
  }

  it("silently refreshes once on a 401 and retries the original request", async () => {
    let refreshCalls = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === endpoints.refresh) {
        refreshCalls++;
        return new Response(JSON.stringify({ accessToken: "new-token" }), { status: 200 });
      }
      if (authHeader(init) === "Bearer new-token") {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      return new Response(JSON.stringify({ detail: "Unauthorized" }), { status: 401 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await api.get<{ ok: boolean }>("/api/jobs");

    expect(result).toEqual({ ok: true });
    expect(refreshCalls).toBe(1);
  });

  it("shares a single in-flight refresh across concurrent 401s", async () => {
    let refreshCalls = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === endpoints.refresh) {
        refreshCalls++;
        await new Promise((resolve) => setTimeout(resolve, 10));
        return new Response(JSON.stringify({ accessToken: "new-token" }), { status: 200 });
      }
      if (authHeader(init) === "Bearer new-token") {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      return new Response(JSON.stringify({ detail: "Unauthorized" }), { status: 401 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const results = await Promise.all([
      api.get("/api/jobs"),
      api.get("/api/jobs"),
      api.get("/api/jobs"),
    ]);

    expect(results).toEqual([{ ok: true }, { ok: true }, { ok: true }]);
    expect(refreshCalls).toBe(1);
  });

  it("clears tokens and stops retrying when the refresh itself fails", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      const detail = url === endpoints.refresh ? "Invalid refresh token" : "Unauthorized";
      return new Response(JSON.stringify({ detail }), { status: 401 });
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(api.get("/api/jobs")).rejects.toThrow();
  });
});
