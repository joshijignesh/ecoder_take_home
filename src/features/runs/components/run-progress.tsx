import { Radio } from "lucide-react";
import { ProgressBar } from "@/components/ui/progress-bar";
import { StatusBadge } from "@/components/ui/status-badge";
import type { Stage } from "@/types";

export function RunProgress({ stage, progressPct }: { stage: Stage | null; progressPct: number }) {
  return (
    <div className="space-y-3 rounded-xl border border-border bg-surface p-5 shadow-sm">
      <div className="flex items-center justify-between">
        {stage ? (
          <StatusBadge value={stage} />
        ) : (
          <span className="flex items-center gap-1.5 text-xs font-medium text-muted">
            <Radio className="size-3.5 animate-pulse" aria-hidden />
            Connecting…
          </span>
        )}
        <span className="font-mono text-sm tabular-nums text-muted-strong">{progressPct}%</span>
      </div>
      <ProgressBar value={progressPct} />
    </div>
  );
}
