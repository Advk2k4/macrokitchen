export function NotConfigured() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center px-6">
      <h1 className="text-xl font-bold">Almost there</h1>
      <p className="mt-2 text-muted">
        Supabase isn&apos;t connected yet. Add <code className="font-mono">NEXT_PUBLIC_SUPABASE_URL</code> and{" "}
        <code className="font-mono">NEXT_PUBLIC_SUPABASE_ANON_KEY</code> to <code className="font-mono">.env.local</code>{" "}
        (or your Vercel project settings), then reload.
      </p>
    </main>
  );
}
