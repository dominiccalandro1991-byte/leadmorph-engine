import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, ShieldCheck } from "lucide-react";
import { AppShell } from "@/components/app-shell";
import { AuthCard } from "@/components/auth-card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { UserButton } from "@/lib/auth/gates";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { useIsMounted } from "@/lib/use-mounted";

export const Route = createFileRoute("/login")({ component: LoginPage });

function LoginPage() {
  const navigate = useNavigate();
  const { user, isPending } = useCurrentUserState();
  const mounted = useIsMounted();

  if (mounted && !isPending && user && !user.isDevFallback) {
    return (
      <AppShell>
        <div className="mx-auto w-full max-w-md py-8">
          <Card>
            <CardHeader className="gap-2">
              <Badge variant="accent" className="w-fit gap-1.5">
                <ShieldCheck className="size-3.5" />
                Signed in
              </Badge>
              <CardTitle className="font-display text-3xl">Workspace active</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="rounded-lg border border-border bg-bg p-4">
                <UserButton />
              </div>
              <Button asChild className="min-h-11 w-full">
                <Link to="/">
                  <ArrowLeft className="size-4" />
                  Open Pipeline
                </Link>
              </Button>
            </CardContent>
          </Card>
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell>
      <AuthCard onAuthenticated={() => navigate({ to: "/" })} />
    </AppShell>
  );
}
