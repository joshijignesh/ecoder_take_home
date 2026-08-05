"use client";

import { useCallback, useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { jobKeys, useJob } from "@/features/jobs/hooks";
import { useRun, useStartRun } from "@/features/runs/hooks/use-runs";
import { useRunStream } from "@/features/runs/hooks/use-run-stream";

/**
 * Orchestrates a job detail screen: resumes watching an in-progress run on mount, starts new runs,
 * and loads the full EncodeRun (for its `result`/`error`) once a run reaches a terminal stage. Kept
 * out of the page component so `jobs/[id]/page.tsx` stays composition-only.
 */
export function useJobRun(jobId: string) {
  const jobQuery = useJob(jobId);
  const job = jobQuery.data;
  const startRunMutation = useStartRun();
  const queryClient = useQueryClient();

  const [activeRunId, setActiveRunId] = useState<string | null>(null);

  useEffect(() => {
    if (job?.status === "RUNNING" && job.latestRunId) setActiveRunId(job.latestRunId);
  }, [job?.status, job?.latestRunId]);

  const handleTerminal = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: jobKeys.detail(jobId) });
    queryClient.invalidateQueries({ queryKey: jobKeys.all });
  }, [queryClient, jobId]);

  const stream = useRunStream(activeRunId, handleTerminal);

  // While a run is being watched, its outcome comes from the stream. Otherwise (a job that was
  // already finished when the page loaded) fall back to the job's own status. Reading the stream
  // first is what stops a freshly started run from briefly showing the previous run's results.
  //
  // The `stream.runId === activeRunId` check matters: starting a run swaps `activeRunId` a render
  // before the stream resets, so for one render the *previous* run's "completed" status sits next to
  // the *new* run id. Without the guard that render would fetch and permanently cache the new run's
  // still-empty snapshot as if it were the final result.
  const runId = activeRunId ?? job?.latestRunId ?? null;
  const isTerminal = activeRunId
    ? stream.runId === activeRunId && (stream.status === "completed" || stream.status === "failed")
    : job?.status === "COMPLETED" || job?.status === "FAILED";

  const runQuery = useRun(runId, isTerminal);

  const start = useCallback(async () => {
    const { runId: startedRunId } = await startRunMutation.mutateAsync(jobId);
    setActiveRunId(startedRunId);
    queryClient.invalidateQueries({ queryKey: jobKeys.detail(jobId) });
  }, [jobId, startRunMutation, queryClient]);

  return {
    jobQuery,
    job,
    stream,
    finalRun: runQuery.data ?? null,
    start,
    isStarting: startRunMutation.isPending,
  };
}
