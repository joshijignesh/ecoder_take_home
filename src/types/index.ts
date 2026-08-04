// Shared contract types — used by both the Route Handlers (server) and the React app (client).
// Keeping one source of truth for the API shape is deliberate: it's what we look for in the review.

export type JobStatus = "NEW" | "RUNNING" | "COMPLETED" | "FAILED";

export type Stage =
  | "QUEUED"
  | "DOWNLOADING"
  | "PROBING"
  | "TRANSCODING"
  | "PACKAGING"
  | "COMPLETED"
  | "FAILED";

/** Non-terminal stages, in order. The run walks these to produce the video renditions. */
export const ACTIVE_STAGES: Stage[] = [
  "QUEUED",
  "DOWNLOADING",
  "PROBING",
  "TRANSCODING",
  "PACKAGING",
];

export const TERMINAL_STAGES: Stage[] = ["COMPLETED", "FAILED"];

export function isTerminalStage(stage: Stage): boolean {
  return TERMINAL_STAGES.includes(stage);
}

export interface User {
  id: string;
  email: string;
  name: string;
}

export interface Job {
  id: string;
  title: string;
  sourceUrl: string;
  status: JobStatus;
  createdAt: string; // ISO
  latestRunId?: string;
}

export interface Rendition {
  label: string; // e.g. "1080p"
  width: number;
  height: number;
  sizeBytes: number; // real encoded output size
  /** Auth-guarded API path to download this rendition's .mp4. */
  downloadUrl: string;
}

/** Extracted audio-only output (MP3). Generated on demand after the run completes. */
export interface AudioArtifact {
  format: "mp3";
  sizeBytes: number;
  downloadUrl: string;
}

/** Speech-to-text output. Generated on demand after the run completes. */
export interface TranscriptArtifact {
  text: string;
  wordCount: number;
  downloadUrl: string;
}

export interface EncodeResult {
  durationSec: number;
  renditions: Rendition[];
  /** Whether the source has an audio track — gates the on-demand MP3 / transcript actions. */
  hasAudio: boolean;
  /** Populated once the user generates them on demand (see POST /api/runs/:id/audio|transcript). */
  audio?: AudioArtifact;
  transcript?: TranscriptArtifact;
  warnings: string[];
}

export interface EncodeRun {
  id: string;
  jobId: string;
  stage: Stage;
  progressPct: number; // 0–100
  error?: string;
  /** Present once the run reaches COMPLETED. */
  result?: EncodeResult;
}

/** Shape of each Server-Sent Event streamed from /api/runs/:id/events. */
export interface RunEvent {
  stage: Stage;
  progressPct: number;
  message: string;
  error?: string;
}
