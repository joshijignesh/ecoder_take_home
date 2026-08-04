"use client";

import { useMutation } from "@tanstack/react-query";
import { api } from "@/services/api";
import { endpoints } from "@/services/endpoints";
import type { AudioArtifact, EncodeRun, TranscriptArtifact } from "@/types";

export function useStartRun() {
  return useMutation({
    mutationFn: (jobId: string) => api.post<{ runId: string }>(endpoints.runs, { jobId }),
  });
}

/** Imperative one-shot fetch of a run's current state — used once the stream reports COMPLETED. */
export function fetchRun(runId: string) {
  return api.get<EncodeRun>(endpoints.run(runId));
}

/** On-demand MP3 extraction for a completed run. */
export function generateAudio(runId: string) {
  return api.post<AudioArtifact>(endpoints.runAudio(runId));
}

/** On-demand speech-to-text for a completed run. */
export function generateTranscript(runId: string) {
  return api.post<TranscriptArtifact>(endpoints.runTranscript(runId));
}
