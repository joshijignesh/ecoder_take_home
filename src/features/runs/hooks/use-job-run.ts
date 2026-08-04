"use client";

import { useCallback, useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { jobKeys, useJob } from "@/features/jobs/hooks";
import { fetchRun, useStartRun } from "@/features/runs/hooks/use-runs";
import { useRunStream } from "@/features/runs/hooks/use-run-stream";
import type { EncodeRun } from "@/types";

/**
 * Orchestrates a job detail screen: resumes watching an in-progress run on mount, starts new runs,
 * and fetches the full EncodeRun (for its `result`/`error`) once a run reaches a terminal stage —
 * the SSE RunEvent only carries stage/progress/message, not the rendition table. Kept out of the
 * page component so `jobs/[id]/page.tsx` stays composition-only.
 */
export function useJobRun(jobId: string) {
  const jobQuery = useJob(jobId);
  const job = jobQuery.data;
  const startRunMutation = useStartRun();
  const queryClient = useQueryClient();

  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [finalRun, setFinalRun] = useState<EncodeRun | null>(null);

  useEffect(() => {
    if (job?.status === "RUNNING" && job.latestRunId) setActiveRunId(job.latestRunId);
  }, [job?.status, job?.latestRunId]);

  const handleTerminal = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: jobKeys.detail(jobId) });
    queryClient.invalidateQueries({ queryKey: jobKeys.all });
  }, [queryClient, jobId]);

  const stream = useRunStream(activeRunId, handleTerminal);

  useEffect(() => {
    const runId = job?.latestRunId;
    const isTerminal =
      stream.status === "completed" ||
      stream.status === "failed" ||
      job?.status === "COMPLETED" ||
      job?.status === "FAILED";
    if (!runId || !isTerminal) return;

    let cancelled = false;
    fetchRun(runId).then((run) => {
      if (!cancelled) setFinalRun(run);
    });
    return () => {
      cancelled = true;
    };
  }, [job?.latestRunId, job?.status, stream.status]);

  const start = useCallback(async () => {
    setFinalRun(null);
    const { runId } = await startRunMutation.mutateAsync(jobId);
    setActiveRunId(runId);
    queryClient.invalidateQueries({ queryKey: jobKeys.detail(jobId) });
  }, [jobId, startRunMutation, queryClient]);

  return { jobQuery, job, stream, finalRun, start, isStarting: startRunMutation.isPending };
}
