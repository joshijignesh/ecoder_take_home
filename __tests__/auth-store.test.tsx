import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import type { User } from "@/types";

const replace = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace }) }));

const DEMO: User = { id: "u_demo", email: "demo@encodr.dev", name: "Demo User" };

/**
 * The token store reads localStorage when the module first loads, so each case has to seed storage
 * and then re-import it. That module-load read is the whole point: it's what lets the first client
 * render already know whether there's a session, instead of gating the app behind a hydration effect.
 */
async function mountWithStorage(seed: Record<string, string>) {
  window.localStorage.clear();
  for (const [key, value] of Object.entries(seed)) window.localStorage.setItem(key, value);
  vi.resetModules();

  const { AuthProvider, useAuth } = await import("@/features/auth/auth-context");
  const tokenStore = await import("@/lib/token-store");

  const renders: Array<{ ready: boolean; email: string | null }> = [];
  function Probe() {
    const { user, ready } = useAuth();
    renders.push({ ready, email: user?.email ?? null });
    return <span data-testid="who">{user?.email ?? "anonymous"}</span>;
  }

  const view = render(
    <AuthProvider>
      <Probe />
    </AuthProvider>,
  );
  return { renders, view, tokenStore };
}

describe("auth store hydration", () => {
  beforeEach(() => {
    replace.mockClear();
  });

  it("knows about a stored session on the very first render", async () => {
    const { renders } = await mountWithStorage({
      "encodr.user": JSON.stringify(DEMO),
      "encodr.accessToken": "stored-access",
      "encodr.refreshToken": "stored-refresh",
    });

    expect(screen.getByTestId("who")).toHaveTextContent("demo@encodr.dev");
    // The assertion that matters: no `ready: false` pass to wait through before the app can mount
    // and start fetching. Previously this took two renders plus an effect.
    expect(renders[0]).toEqual({ ready: true, email: "demo@encodr.dev" });
  });

  it("makes the stored tokens available to the api layer without an effect", async () => {
    const { tokenStore } = await mountWithStorage({
      "encodr.user": JSON.stringify(DEMO),
      "encodr.accessToken": "stored-access",
      "encodr.refreshToken": "stored-refresh",
    });

    expect(tokenStore.getAccessToken()).toBe("stored-access");
    expect(tokenStore.getRefreshToken()).toBe("stored-refresh");
  });

  it("reports a ready, signed-out state when storage is empty", async () => {
    const { renders } = await mountWithStorage({});

    expect(screen.getByTestId("who")).toHaveTextContent("anonymous");
    expect(renders[0]).toEqual({ ready: true, email: null });
  });

  it("re-renders subscribers when the session is cleared", async () => {
    const { tokenStore } = await mountWithStorage({
      "encodr.user": JSON.stringify(DEMO),
      "encodr.accessToken": "stored-access",
    });
    expect(screen.getByTestId("who")).toHaveTextContent("demo@encodr.dev");

    tokenStore.clearTokens();

    expect(await screen.findByText("anonymous")).toBeInTheDocument();
    expect(tokenStore.getAccessToken()).toBeNull();
    expect(window.localStorage.getItem("encodr.user")).toBeNull();
  });
});
