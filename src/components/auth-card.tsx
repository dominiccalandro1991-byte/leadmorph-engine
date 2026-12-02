import { useState } from "react";
import { Lock, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { Mark } from "@/components/mark";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { GROK_PROVIDERS, authClient, authEnabled } from "@/lib/auth/client";
import { SignInButtons } from "@/lib/auth/gates";

export function AuthCard({
  onAuthenticated,
}: {
  onAuthenticated?: () => void | Promise<void>;
}) {
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError(null);

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      setError("Enter both an email address and password.");
      return;
    }
    if (mode === "signup" && password.length < 8) {
      setError("Password must be at least 8 characters.");
      return;
    }

    setBusy(true);
    try {
      if (mode === "signup") {
        const res = await authClient.signUp.email({
          email: trimmedEmail,
          password,
          name: name.trim() || trimmedEmail.split("@")[0] || "Founder",
        });
        if (res.error) {
          setError(res.error.message ?? "Could not create account");
          setBusy(false);
          return;
        }
        toast.success("Workspace created — 120 starting credits provisioned");
      } else {
        const res = await authClient.signIn.email({
          email: trimmedEmail,
          password,
        });
        if (res.error) {
          setError(res.error.message ?? "Invalid email or password");
          setBusy(false);
          return;
        }
        toast.success("Signed in");
      }
      await authClient.getSession().catch(() => undefined);
      setBusy(false);
      await onAuthenticated?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed");
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-md flex-col items-center justify-center py-4 sm:py-10">
      <Card className="w-full">
        <CardHeader className="gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Mark className="size-6 text-accent" />
              <span className="font-display text-lg leading-none">LeadMorph</span>
            </div>
            <Badge variant="accent" className="gap-1.5">
              <ShieldCheck className="size-3.5" />
              Non-Shrinking Credits
            </Badge>
          </div>
          <CardTitle className="font-display text-3xl leading-tight">
            {mode === "signin" ? "Sign in to LeadMorph" : "Create your workspace"}
          </CardTitle>
          <p className="text-sm text-muted">
            Score leads locally with Helix Lattice, filter duplicates before AI spend, and compile
            channel-ready sequences.
          </p>
        </CardHeader>

        <CardContent className="space-y-5">
          <div
            role="tablist"
            aria-label="Authentication mode"
            className="grid grid-cols-2 gap-1.5 rounded-lg border border-border bg-bg p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === "signin"}
              onClick={() => {
                setMode("signin");
                setError(null);
              }}
              className={`min-h-11 rounded-md text-sm font-medium transition-colors ${
                mode === "signin" ? "bg-surface-2 text-fg" : "text-muted hover:text-fg"
              }`}
            >
              Sign in
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "signup"}
              onClick={() => {
                setMode("signup");
                setError(null);
              }}
              className={`min-h-11 rounded-md text-sm font-medium transition-colors ${
                mode === "signup" ? "bg-surface-2 text-fg" : "text-muted hover:text-fg"
              }`}
            >
              Create account
            </button>
          </div>

          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
            {mode === "signup" && (
              <div className="space-y-1.5">
                <Label htmlFor="auth-name">Full name</Label>
                <Input
                  id="auth-name"
                  type="text"
                  autoComplete="name"
                  placeholder="Alex Rivera"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="min-h-11"
                />
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="auth-email">Work email</Label>
              <Input
                id="auth-email"
                type="email"
                autoComplete="email"
                required
                placeholder="you@company.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="min-h-11"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="auth-password">Password</Label>
              <Input
                id="auth-password"
                type="password"
                autoComplete={mode === "signin" ? "current-password" : "new-password"}
                required
                minLength={8}
                placeholder="At least 8 characters"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="min-h-11"
              />
            </div>

            {error && (
              <p
                role="alert"
                className="rounded-md border border-danger/40 bg-bg px-3 py-2 text-xs text-danger"
              >
                {error}
              </p>
            )}

            <Button type="submit" className="min-h-11 w-full" disabled={busy}>
              <Lock className="size-4" />
              {busy
                ? mode === "signin"
                  ? "Signing in…"
                  : "Creating account…"
                : mode === "signin"
                  ? "Sign in with email"
                  : "Create account · 120 free credits"}
            </Button>
          </form>

          {authEnabled && GROK_PROVIDERS.length > 0 && (
            <div className="space-y-3 border-t border-border pt-4">
              <p className="text-center text-xs tracking-wide text-muted uppercase">
                Or continue with
              </p>
              <SignInButtons />
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
