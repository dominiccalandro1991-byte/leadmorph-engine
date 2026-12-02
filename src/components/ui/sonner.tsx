import { Toaster as Sonner } from "sonner";
import { useIsMounted } from "@/lib/use-mounted";

function Toaster() {
  const mounted = useIsMounted();
  if (!mounted) return null;

  return (
    <Sonner
      theme="dark"
      className="toaster group"
      toastOptions={{
        classNames: {
          toast: "bg-surface-2 text-fg border-border",
          description: "text-muted",
        },
      }}
    />
  );
}

export { Toaster };
