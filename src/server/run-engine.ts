import { randomUUID } from "node:crypto";
import { mkdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AudioArtifact, EncodeResult, EncodeRun, Rendition, Stage, TranscriptArtifact } from "@/types";
import {
  decodeToPcm16kMono,
  downloadSource,
  EncodeError,
  extractAudio,
  probe,
  transcode,
} from "@/server/ffmpeg";
import { transcribe } from "@/server/transcribe";

// In-memory store. A single Node process in `next dev`, so a module-level Map is fine for this
// exercise — no database. Each record carries its own live pipeline state, mutated in place as the
// real ffmpeg pipeline advances; `getRun` just snapshots it (it's no longer a function of the clock).
const runs = new Map<string, RunRecord>();

export interface RunRecord {
  id: string;
  jobId: string;
  sourceUrl: string;
  startedAt: number; // epoch ms
  workDir: string; // scratch dir: the downloaded source + all generated artifacts
  controller: AbortController; // aborts the in-flight download / ffmpeg process on cancel
  durationSec: number; // filled after PROBING; reused by the on-demand audio/transcript ops
  stage: Stage;
  progressPct: number;
  error?: string;
  result?: EncodeResult;
}

export const STAGE_MESSAGE: Record<Stage, string> = {
  QUEUED: "Waiting for a worker to pick up the job…",
  DOWNLOADING: "Downloading source media…",
  PROBING: "Probing container and stream metadata…",
  TRANSCODING: "Transcoding video and audio streams…",
  PACKAGING: "Packaging output renditions…",
  COMPLETED: "Encode complete.",
  FAILED: "Encode failed.",
};

// Overall progress bands. Download and transcode fill their band from real sub-progress.
const DOWNLOAD_BAND: [number, number] = [2, 20];
const TRANSCODE_BAND: [number, number] = [25, 95];

interface RenditionTarget {
  label: string;
  height: number;
}

// The rendition ladder. We only ever downscale — a 720p source yields 720p + 480p, never a fake
// upscaled 1080p. A source shorter than the smallest rung yields a single rendition at its own height.
const RENDITION_LADDER: RenditionTarget[] = [
  { label: "1080p", height: 1080 },
  { label: "720p", height: 720 },
  { label: "480p", height: 480 },
];

/** Pure rendition selection — kept exported so it's unit-testable without touching ffmpeg. */
export function selectRenditions(sourceHeight: number): RenditionTarget[] {
  const fits = RENDITION_LADDER.filter((r) => r.height <= sourceHeight);
  if (fits.length > 0) return fits;
  const even = Math.max(2, Math.floor(sourceHeight / 2) * 2); // H.264 needs even dimensions
  return [{ label: `${even}p`, height: even }];
}

function sourcePath(record: RunRecord): string {
  return join(record.workDir, "source");
}

function setProgress(record: RunRecord, stage: Stage, pct: number): void {
  record.stage = stage;
  record.progressPct = Math.min(99, Math.max(record.progressPct, Math.round(pct)));
}

function lerp([lo, hi]: [number, number], fraction: number): number {
  return lo + (hi - lo) * Math.min(1, Math.max(0, fraction));
}

/**
 * The run: download → probe → transcode video renditions → complete. Runs detached (fire-and-forget)
 * from `createRun`, mutating the record in place so `getRun`/the SSE stream see live progress. The
 * downloaded source is *kept* on disk after completion so the MP3 and transcript can be produced on
 * demand later (see `generateAudio` / `generateTranscript`) without re-downloading.
 */
async function runPipeline(record: RunRecord): Promise<void> {
  const { signal } = record.controller;

  try {
    await mkdir(record.workDir, { recursive: true });

    setProgress(record, "DOWNLOADING", DOWNLOAD_BAND[0]);
    await downloadSource(
      record.sourceUrl,
      sourcePath(record),
      (received, total) => {
        if (total) setProgress(record, "DOWNLOADING", lerp(DOWNLOAD_BAND, received / total));
      },
      signal,
    );
    setProgress(record, "DOWNLOADING", DOWNLOAD_BAND[1]);

    setProgress(record, "PROBING", 22);
    const info = await probe(sourcePath(record));
    if (!info.hasVideo) throw new EncodeError("Probe failed: the source has no video stream to transcode.");
    record.durationSec = info.durationSec;

    const targets = selectRenditions(info.height);
    const renditions: Rendition[] = [];
    for (let j = 0; j < targets.length; j++) {
      const target = targets[j];
      const outPath = join(record.workDir, `${target.label}.mp4`);
      await transcode({
        input: sourcePath(record),
        output: outPath,
        height: target.height,
        durationSec: info.durationSec,
        signal,
        onProgress: (frac) => setProgress(record, "TRANSCODING", lerp(TRANSCODE_BAND, (j + frac) / targets.length)),
      });
      const outInfo = await probe(outPath); // measure the real output — dimensions + byte size
      const { size } = await stat(outPath);
      renditions.push({
        label: target.label,
        width: outInfo.width,
        height: outInfo.height,
        sizeBytes: size,
        downloadUrl: `/api/runs/${record.id}/download/${target.label}`,
      });
    }

    setProgress(record, "PACKAGING", 97);
    const warnings: string[] = [];
    if (!info.audioCodec) warnings.push("Source had no audio track — the renditions are silent.");

    record.result = {
      durationSec: Math.round(info.durationSec),
      renditions,
      hasAudio: Boolean(info.audioCodec),
      warnings,
    };
    record.stage = "COMPLETED";
    record.progressPct = 100;
  } catch (e) {
    record.stage = "FAILED";
    record.error = e instanceof EncodeError ? e.message : "Encode failed due to an unexpected error.";
    void rm(record.workDir, { recursive: true, force: true }).catch(() => {});
  }
}

export function createRun(jobId: string, sourceUrl: string): RunRecord {
  const id = `r_${randomUUID().slice(0, 8)}`;
  const record: RunRecord = {
    id,
    jobId,
    sourceUrl,
    startedAt: Date.now(),
    workDir: join(tmpdir(), "encodr-runs", id),
    controller: new AbortController(),
    durationSec: 0,
    stage: "QUEUED",
    progressPct: 0,
  };
  runs.set(id, record);
  void runPipeline(record);
  return record;
}

// --- On-demand artifact generation ---------------------------------------------------------------
// Produced only when the user asks for them after the run completes, reusing the retained source.
// Each is idempotent (returns the existing artifact) and de-duplicates concurrent requests so a
// double-click doesn't run ffmpeg/Whisper twice.
const inFlight = new Map<string, Promise<AudioArtifact | TranscriptArtifact>>();

function requireCompleted(runId: string): RunRecord {
  const record = runs.get(runId);
  if (!record) throw new EncodeError("Run not found.");
  if (record.stage !== "COMPLETED" || !record.result) throw new EncodeError("Run has not finished yet.");
  return record;
}

export async function generateAudio(runId: string): Promise<AudioArtifact> {
  const record = requireCompleted(runId);
  if (record.result!.audio) return record.result!.audio;
  if (!record.result!.hasAudio) throw new EncodeError("This source has no audio track to extract.");

  const key = `${runId}:audio`;
  const existing = inFlight.get(key) as Promise<AudioArtifact> | undefined;
  if (existing) return existing;

  const task = (async (): Promise<AudioArtifact> => {
    const outPath = join(record.workDir, "audio.mp3");
    await extractAudio({ input: sourcePath(record), output: outPath, durationSec: record.durationSec });
    const { size } = await stat(outPath);
    const artifact: AudioArtifact = {
      format: "mp3",
      sizeBytes: size,
      downloadUrl: `/api/runs/${runId}/download/audio`,
    };
    record.result!.audio = artifact;
    return artifact;
  })();
  inFlight.set(key, task);
  try {
    return await task;
  } finally {
    inFlight.delete(key);
  }
}

export async function generateTranscript(runId: string): Promise<TranscriptArtifact> {
  const record = requireCompleted(runId);
  if (record.result!.transcript) return record.result!.transcript;
  if (!record.result!.hasAudio) throw new EncodeError("This source has no audio track to transcribe.");

  const key = `${runId}:transcript`;
  const existing = inFlight.get(key) as Promise<TranscriptArtifact> | undefined;
  if (existing) return existing;

  const task = (async (): Promise<TranscriptArtifact> => {
    const samples = await decodeToPcm16kMono(sourcePath(record)); // 16k mono PCM for Whisper
    const { text, wordCount } = await transcribe(samples);
    await writeFile(join(record.workDir, "transcript.txt"), `${text}\n`, "utf8");
    const artifact: TranscriptArtifact = {
      text,
      wordCount,
      downloadUrl: `/api/runs/${runId}/download/transcript`,
    };
    record.result!.transcript = artifact;
    return artifact;
  })();
  inFlight.set(key, task);
  try {
    return await task;
  } finally {
    inFlight.delete(key);
  }
}

function snapshot(record: RunRecord): EncodeRun {
  return {
    id: record.id,
    jobId: record.jobId,
    stage: record.stage,
    progressPct: record.progressPct,
    ...(record.error ? { error: record.error } : {}),
    ...(record.result ? { result: record.result } : {}),
  };
}

export function getRunRecord(id: string): RunRecord | null {
  return runs.get(id) ?? null;
}

export function getRun(id: string): EncodeRun | null {
  const record = runs.get(id);
  return record ? snapshot(record) : null;
}

export interface ArtifactFile {
  path: string;
  contentType: string;
  filename: string;
}

/**
 * Resolves a completed run + artifact key to an on-disk file, or null if it doesn't exist. The key
 * is matched against the run's actual produced artifacts (a rendition label, `audio`, or
 * `transcript`) rather than interpolated blindly, so a caller can't traverse out of the work dir.
 */
export function getArtifactFile(runId: string, key: string): ArtifactFile | null {
  const record = runs.get(runId);
  if (!record || record.stage !== "COMPLETED" || !record.result) return null;
  const result = record.result;

  if (result.renditions.some((r) => r.label === key)) {
    return { path: join(record.workDir, `${key}.mp4`), contentType: "video/mp4", filename: `${runId}-${key}.mp4` };
  }
  if (key === "audio" && result.audio) {
    return { path: join(record.workDir, "audio.mp3"), contentType: "audio/mpeg", filename: `${runId}-audio.mp3` };
  }
  if (key === "transcript" && result.transcript) {
    return {
      path: join(record.workDir, "transcript.txt"),
      contentType: "text/plain; charset=utf-8",
      filename: `${runId}-transcript.txt`,
    };
  }
  return null;
}

/** Test-only helper: run the pipeline to a terminal stage and resolve the final snapshot. */
export async function runToCompletion(jobId: string, sourceUrl: string): Promise<EncodeRun> {
  const record = createRun(jobId, sourceUrl);
  while (record.stage !== "COMPLETED" && record.stage !== "FAILED") {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return snapshot(record);
}
