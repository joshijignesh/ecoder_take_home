"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/features/auth/auth-context";
import { AppHeader } from "@/components/layout/app-header";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const { user, ready, logout } = useAuth();
  const router = useRouter();

  // Client-side route guard: tokens live in localStorage, so the redirect has to happen here
  // once hydration is done. `ready` prevents a flash-redirect before we've read storage.
  useEffect(() => {
    if (ready && !user) router.replace("/signin");
  }, [ready, user, router]);

  if (!ready || !user) {
    return (
      <div className="grid min-h-screen place-items-center text-sm text-muted">Loading…</div>
    );
  }

  return (
    <div className="min-h-screen">
      <AppHeader email={user.email} onSignOut={logout} />
      <main className="mx-auto max-w-4xl px-4 py-8">{children}</main>
    </div>
  );
}
