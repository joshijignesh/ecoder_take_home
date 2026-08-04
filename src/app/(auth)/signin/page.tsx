"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { AlertCircle, Eye, EyeOff, Lock, Mail } from "lucide-react";
import { loginSchema, type LoginInput } from "@/features/auth/schemas";
import { useAuth } from "@/features/auth/auth-context";
import { TextField } from "@/components/ui/text-field";
import { Button } from "@/components/ui/button";
import { Logo } from "@/components/layout/logo";

export default function SignInPage() {
  const { login, user, ready } = useAuth();
  const router = useRouter();
  const [formError, setFormError] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginInput>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: "demo@encodr.dev", password: "" },
  });

  useEffect(() => {
    if (ready && user) router.replace("/jobs");
  }, [ready, user, router]);

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    try {
      await login(values.email, values.password);
      router.replace("/jobs");
    } catch (e) {
      setFormError(e instanceof Error ? e.message : "Login failed");
    }
  });

  return (
    <div className="grid min-h-screen place-items-center px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center text-center">
          <Logo className="mb-4 [&_span:last-child]:text-xl" />
          <h1 className="text-lg font-semibold tracking-tight">Sign in to your dashboard</h1>
          <p className="mt-1 text-sm text-muted">Manage and monitor your encode jobs.</p>
        </div>

        <div className="rounded-xl border border-border bg-surface p-6 shadow-sm">
          <form onSubmit={onSubmit} className="space-y-4" noValidate>
            <TextField
              label="Email"
              type="email"
              autoComplete="username"
              icon={<Mail />}
              error={errors.email?.message}
              {...register("email")}
            />

            <div className="relative">
              <TextField
                label="Password"
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                icon={<Lock />}
                error={errors.password?.message}
                {...register("password")}
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? "Hide password" : "Show password"}
                className="absolute right-3 top-9 text-muted transition-colors hover:text-foreground"
              >
                {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
              </button>
            </div>

            {formError ? (
              <div className="flex items-start gap-2 rounded-lg border border-danger-border bg-danger-subtle px-3 py-2 text-sm text-danger-foreground">
                <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
                <span>{formError}</span>
              </div>
            ) : null}

            <Button type="submit" loading={isSubmitting} className="w-full">
              {isSubmitting ? "Signing in…" : "Sign in"}
            </Button>
          </form>
        </div>

        <p className="mt-6 text-center text-xs text-muted">
          Demo credentials · <span className="font-medium text-muted-strong">demo@encodr.dev</span>{" "}
          / <span className="font-medium text-muted-strong">password123</span>
        </p>
      </div>
    </div>
  );
}
