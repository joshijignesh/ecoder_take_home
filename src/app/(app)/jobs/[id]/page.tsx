"use client";

import { use } from "react";
import Link from "next/link";
import { AlertCircle, ArrowLeft, Link2, Play } from "lucide-react";
import { StatusBadge } from "@/components/ui/status-badge";
import { Button } from "@/components/ui/button";
import { useJobRun } from "@/features/runs/hooks/use-job-run";
import { RunProgress } from "@/features/runs/components/run-progress";
import { RunLog } from "@/features/runs/components/run-log";
import { RunFailed } from "@/features/runs/components/run-failed";
import { RunResults } from "@/features/runs/components/run-results";

export default function JobDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { jobQuery, job, stream, finalRun, start, isStarting } = useJobRun(id);

  if (jobQuery.isLoading) {
    return <p className="text-sm text-muted">Loading job…</p>;
  }
  if (jobQuery.isError || !job) {
    return (
      <div className="flex items-center gap-2 text-sm text-danger-foreground">
        <AlertCircle className="size-4" aria-hidden />
        Job not found.
        <Link href="/jobs" className="font-medium text-accent-subtle-foreground hover:underline">
          Back to jobs
        </Link>
      </div>
    );
  }

  const isLive = stream.status === "connecting" || stream.status === "running";

  return (
    <div className="space-y-6">
      <Link
        href="/jobs"
        className="inline-flex items-center gap-1.5 text-sm text-muted transition-colors hover:text-foreground"
      >
        <ArrowLeft className="size-4" aria-hidden />
        All jobs
      </Link>

      <div className="rounded-xl border border-border bg-surface p-5 shadow-sm">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 className="truncate text-lg font-semibold tracking-tight">{job.title}</h1>
            <p className="mt-1 flex items-center gap-1.5 text-sm text-muted">
              <Link2 className="size-3.5 shrink-0" aria-hidden />
              <span className="truncate">{job.sourceUrl}</span>
            </p>
          </div>
          <StatusBadge value={job.status} />
        </div>

        {job.status === "NEW" ? (
          <div className="mt-4 border-t border-border pt-4">
            <Button onClick={start} loading={isStarting} icon={<Play />}>
              {isStarting ? "Starting…" : "Start encode"}
            </Button>
          </div>
        ) : null}
      </div>

      {isLive ? <RunProgress stage={stream.stage} progressPct={stream.progressPct} /> : null}

      {stream.log.length > 0 ? (
        <RunLog messages={stream.log} busy={isLive} failed={stream.status === "failed"} />
      ) : null}

      {job.status === "FAILED" ? (
        <RunFailed
          error={finalRun?.error ?? stream.error ?? "The encode failed."}
          onRetry={start}
          retrying={isStarting}
        />
      ) : null}

      {job.status === "COMPLETED" && finalRun?.result ? (
        <RunResults runId={finalRun.id} result={finalRun.result} />
      ) : null}
    </div>
  );
}
