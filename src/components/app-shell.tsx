import { useEffect } from "react";
import { Link } from "@tanstack/react-router";
import { GitMerge, LayoutGrid, LogIn, ScrollText } from "lucide-react";
import { Mark } from "@/components/mark";
import { CreditMeter } from "@/components/credit-meter";
import { Button } from "@/components/ui/button";
import { authEnabled } from "@/lib/auth/client";
import { UserButton } from "@/lib/auth/gates";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { useMorphStore, type ViewId } from "@/lib/store";
import { useIsMounted } from "@/lib/use-mounted";
import { cn } from "@/lib/utils";

const NAV: { id: ViewId; label: string; icon: typeof LayoutGrid }[] = [
  { id: "pipeline", label: "Pipeline", icon: LayoutGrid },
  { id: "studio", label: "Studio", icon: GitMerge },
  { id: "ledger", label: "Ledger", icon: ScrollText },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const hydrate = useMorphStore((s) => s.hydrate);
  const view = useMorphStore((s) => s.view);
  const setView = useMorphStore((s) => s.setView);
  const { user, isPending } = useCurrentUserState();
  const mounted = useIsMounted();

  const isAuthenticated = authEnabled
    ? mounted && !isPending && Boolean(user && !user.isDevFallback)
    : true;

  useEffect(() => {
    if (isAuthenticated) {
      hydrate();
    }
  }, [isAuthenticated, hydrate]);

  return (
    <div className="min-h-dvh overflow-x-clip bg-bg text-fg">
      <header className="sticky top-0 z-40 border-b border-border bg-bg/95 backdrop-blur-sm">
        <div className="mx-auto flex max-w-7xl items-center gap-2.5 px-4 py-3 sm:gap-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5">
            <Mark className="shrink-0 text-accent" />
            <div className="min-w-0">
              <p className="truncate font-display text-lg leading-none tracking-tight">LeadMorph</p>
              <p className="hidden text-[11px] tracking-wide text-muted uppercase sm:block">
                Helix Lattice
              </p>
            </div>
          </div>

          {isAuthenticated && (
            <>
              <nav className="ml-2 hidden items-center gap-1 md:flex" aria-label="Primary">
                {NAV.map((item) => (
                  <Button
                    key={item.id}
                    variant={view === item.id ? "outline" : "ghost"}
                    className="min-h-11 px-3.5"
                    onClick={() => setView(item.id)}
                    aria-current={view === item.id ? "page" : undefined}
                  >
                    <item.icon />
                    {item.label}
                  </Button>
                ))}
              </nav>

              <div className="ml-auto flex items-center gap-2 sm:gap-3">
                <button
                  type="button"
                  onClick={() => setView("ledger")}
                  className="min-h-11 rounded-lg text-left transition-opacity hover:opacity-90"
                  aria-label="Open credits and billing ledger"
                >
                  <CreditMeter compact />
                </button>

                {user && !user.isDevFallback ? (
                  <div className="hidden sm:block">
                    <UserButton />
                  </div>
                ) : (
                  <Link
                    to="/login"
                    className="inline-flex min-h-11 items-center gap-1.5 rounded-md border border-border px-3 text-xs text-muted hover:text-fg"
                    title="Account & Better Auth"
                  >
                    <LogIn className="size-3.5" />
                    <span className="hidden sm:inline">Account</span>
                  </Link>
                )}
              </div>
            </>
          )}
        </div>

        {isAuthenticated && (
          <nav
            className="flex items-center gap-1 overflow-x-auto px-4 pb-3 md:hidden"
            aria-label="Primary mobile"
          >
            {NAV.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setView(item.id)}
                className={cn(
                  "inline-flex min-h-11 min-w-22 items-center justify-center gap-1.5 rounded-md px-3 text-sm",
                  view === item.id ? "bg-surface-2 text-fg" : "text-muted",
                )}
              >
                <item.icon className="size-4" />
                {item.label}
              </button>
            ))}
            {user && !user.isDevFallback && (
              <div className="ml-auto shrink-0 pl-2">
                <UserButton />
              </div>
            )}
          </nav>
        )}
      </header>
      <main className="mx-auto max-w-7xl px-4 pt-6 pb-[max(2rem,env(safe-area-inset-bottom))] sm:px-6 sm:py-8">
        {children}
      </main>
    </div>
  );
}
