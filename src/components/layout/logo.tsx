import { Clapperboard } from "lucide-react";
import { cn } from "@/utils/cn";

export function Logo({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2", className)}>
      <span
        className="grid size-8 place-items-center rounded-lg bg-accent text-accent-foreground shadow-sm"
        aria-hidden
      >
        <Clapperboard className="size-4.5" />
      </span>
      <span className="text-base font-semibold tracking-tight text-foreground">Encodr</span>
    </span>
  );
}
