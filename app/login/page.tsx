"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ChefHat, Loader2, Mail } from "lucide-react";
import { useSession } from "@/lib/auth/session-provider";
import { getSupabase } from "@/lib/supabase/client";
import { NotConfigured } from "@/components/not-configured";

export default function LoginPage() {
  const router = useRouter();
  const { configured, session, loading } = useSession();
  const [step, setStep] = useState<"email" | "code">("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resendIn, setResendIn] = useState(0);
  const codeRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!loading && session) router.replace("/today");
  }, [loading, session, router]);

  useEffect(() => {
    if (resendIn <= 0) return;
    const t = setTimeout(() => setResendIn((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [resendIn]);

  if (!configured) return <NotConfigured />;

  async function sendCode(e?: React.FormEvent) {
    e?.preventDefault();
    setError(null);
    setBusy(true);
    const { error } = await getSupabase().auth.signInWithOtp({
      email: email.trim().toLowerCase(),
      options: { shouldCreateUser: true },
    });
    setBusy(false);
    if (error) {
      setError(
        error.status === 429
          ? "Too many emails requested. Supabase's free email limit is low, so wait a bit and try again."
          : error.message,
      );
      return;
    }
    setStep("code");
    setCode("");
    setResendIn(60);
    setTimeout(() => codeRef.current?.focus(), 50);
  }

  async function verify(token: string) {
    setError(null);
    setBusy(true);
    const { error } = await getSupabase().auth.verifyOtp({
      email: email.trim().toLowerCase(),
      token,
      type: "email",
    });
    setBusy(false);
    if (error) {
      setError("That code didn't work. Check the latest email, or request a new code.");
      return;
    }
    router.replace("/today");
  }

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center px-6 pt-safe pb-safe">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center text-center">
          <div className="mb-4 flex size-16 items-center justify-center rounded-2xl bg-brand text-white shadow-lg shadow-brand/30">
            <ChefHat className="size-9" strokeWidth={2.2} />
          </div>
          <h1 className="text-2xl font-bold tracking-tight">MacroKitchen</h1>
          <p className="mt-1 text-sm text-muted">Recipes, pantry, groceries and macros, synced.</p>
        </div>

        {step === "email" ? (
          <form onSubmit={sendCode} className="space-y-3">
            <label className="block text-sm font-medium" htmlFor="email">
              Email
            </label>
            <input
              id="email"
              type="email"
              inputMode="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              className="input"
            />
            <button type="submit" disabled={busy || !email} className="btn-primary w-full">
              {busy ? <Loader2 className="size-5 animate-spin" /> : <Mail className="size-5" />}
              Email me a sign-in code
            </button>
          </form>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void verify(code);
            }}
            className="space-y-3"
          >
            <p className="text-sm text-muted">
              Enter the code sent to <span className="font-medium text-foreground">{email}</span>.
            </p>
            <input
              ref={codeRef}
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]*"
              maxLength={8}
              value={code}
              onChange={(e) => {
                const v = e.target.value.replace(/\D/g, "");
                // Codes are 6–8 digits depending on the Supabase project's setting (hosted defaults to 8), so
                // don't submit at a fixed length while typing: only when a whole code is pasted or autofilled at
                // once, or the longest possible code is typed. Otherwise the Sign in button submits.
                const pasted = v.length - code.length > 1 && v.length >= 6;
                setCode(v);
                if ((pasted || v.length === 8) && !busy) void verify(v);
              }}
              placeholder="Code"
              aria-label="Sign-in code"
              className="input text-center font-mono text-2xl tracking-[0.4em]"
            />
            <button type="submit" disabled={busy || code.length < 6} className="btn-primary w-full">
              {busy && <Loader2 className="size-5 animate-spin" />}
              Sign in
            </button>
            <div className="flex justify-between text-sm">
              <button type="button" className="text-muted underline-offset-4 hover:underline" onClick={() => setStep("email")}>
                Use a different email
              </button>
              <button
                type="button"
                disabled={resendIn > 0 || busy}
                className="text-brand disabled:text-muted"
                onClick={() => void sendCode()}
              >
                {resendIn > 0 ? `Resend in ${resendIn}s` : "Resend code"}
              </button>
            </div>
          </form>
        )}

        {error && (
          <p role="alert" className="mt-4 rounded-xl bg-red-500/10 px-4 py-3 text-sm text-red-600 dark:text-red-400">
            {error}
          </p>
        )}
      </div>
    </main>
  );
}
