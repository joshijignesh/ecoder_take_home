import { RotateCcw, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";

export function RunFailed({
  error,
  onRetry,
  retrying,
}: {
  error: string;
  onRetry: () => void;
  retrying: boolean;
}) {
  return (
    <div className="rounded-xl border border-danger-border bg-danger-subtle p-5">
      <div className="flex items-start gap-3">
        <span
          className="grid size-9 shrink-0 place-items-center rounded-lg bg-danger/10 text-danger-foreground [&>svg]:size-4.5"
          aria-hidden
        >
          <TriangleAlert />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-danger-foreground">Encode failed</p>
          <p className="mt-0.5 text-sm text-danger-foreground/90">{error}</p>
          <div className="mt-3">
            <Button variant="danger" size="sm" icon={<RotateCcw />} onClick={onRetry} loading={retrying}>
              {retrying ? "Retrying…" : "Retry encode"}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
