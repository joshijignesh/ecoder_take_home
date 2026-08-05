"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { api } from "@/services/api";
import { endpoints } from "@/services/endpoints";
import type { AudioArtifact, EncodeRun, TranscriptArtifact } from "@/types";

export const runKeys = {
  detail: (id: string) => ["runs", id] as const,
};

export function useStartRun() {
  return useMutation({
    mutationFn: (jobId: string) => api.post<{ runId: string }>(endpoints.runs, { jobId }),
  });
}

/**
 * The run's full record (its `result`/`error`), fetched once it reaches a terminal stage — the SSE
 * RunEvent only carries stage/progress/message, not the rendition table.
 *
 * Deliberately a query rather than an effect calling `fetchRun`: completion arrives twice, once from
 * the stream and once from the job refetch it triggers, and a hand-rolled effect fires a request for
 * each. Keyed on the run id, React Query collapses them into a single fetch.
 */
export function useRun(runId: string | null, enabled: boolean) {
  return useQuery({
    queryKey: runKeys.detail(runId ?? ""),
    queryFn: ({ signal }) => api.get<EncodeRun>(endpoints.run(runId as string), signal),
    enabled: Boolean(runId) && enabled,
    staleTime: Infinity, // a terminal run is immutable
  });
}

/** On-demand MP3 extraction for a completed run. */
export function generateAudio(runId: string) {
  return api.post<AudioArtifact>(endpoints.runAudio(runId));
}

/** On-demand speech-to-text for a completed run. */
export function generateTranscript(runId: string) {
  return api.post<TranscriptArtifact>(endpoints.runTranscript(runId));
}
