import { randomUUID } from "node:crypto";
import { mkdir, rm, stat, writeFile } from "node:fs/promises";
import { cpus, tmpdir } from "node:os";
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
  /** Epoch ms the run reached a terminal stage — the clock the retention sweep runs off. */
  completedAt?: number;
  /** True once the retention sweep has deleted this run's scratch dir (see `sweep`). */
  artifactsExpired?: boolean;
  /** Fired once when the run reaches a terminal stage, so the job store can cache the outcome. */
  onTerminal?: (stage: Stage) => void;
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

// --- Scheduling ----------------------------------------------------------------------------------
// Measured on an 8-core box: one run saturates ~1.2 cores (it's decode-bound, not encoder-bound), so
// a handful run happily side by side. Without a ceiling, though, N concurrent "Start encode" clicks
// spawn N ffmpeg processes that thrash each other and starve the event loop. Half the cores keeps the
// machine busy while leaving headroom for the HTTP server itself.
const MAX_CONCURRENT_RUNS = Math.max(1, Math.floor(cpus().length / 2));

const queue: RunRecord[] = [];
let activeRuns = 0;

/** Starts queued runs until the concurrency ceiling is reached. */
function pump(): void {
  while (activeRuns < MAX_CONCURRENT_RUNS && queue.length > 0) {
    const record = queue.shift()!;
    if (record.controller.signal.aborted) continue; // cancelled while it sat in the queue
    activeRuns++;
    void runPipeline(record).finally(() => {
      activeRuns--;
      pump();
    });
  }
}

// --- Retention -----------------------------------------------------------------------------------
// A completed run keeps its source on disk so the MP3/transcript can be produced on demand without
// re-downloading — but "keep" can't mean "forever": each run pins up to MAX_SOURCE_BYTES plus every
// rendition it produced. The sweep expires scratch dirs on a TTL and caps how many records we retain.
const RUN_TTL_MS = 60 * 60_000; // artifacts stay downloadable for an hour after the run finishes
const MAX_RETAINED_RUNS = 50; // hard ceiling on records, oldest terminal runs dropped first
const SWEEP_INTERVAL_MS = 5 * 60_000;

function discardArtifacts(record: RunRecord): void {
  if (record.artifactsExpired) return;
  record.artifactsExpired = true;
  void rm(record.workDir, { recursive: true, force: true }).catch(() => {});
}

/** Expires scratch dirs past their TTL, then drops the oldest terminal records over the cap. */
export function sweep(now: number = Date.now()): void {
  for (const record of runs.values()) {
    if (record.completedAt !== undefined && now - record.completedAt >= RUN_TTL_MS) {
      discardArtifacts(record);
    }
  }

  if (runs.size <= MAX_RETAINED_RUNS) return;
  const evictable = [...runs.values()]
    .filter((r) => r.completedAt !== undefined)
    .sort((a, b) => a.completedAt! - b.completedAt!);
  for (const record of evictable) {
    if (runs.size <= MAX_RETAINED_RUNS) break;
    discardArtifacts(record);
    runs.delete(record.id);
  }
}

// unref'd so the sweep never holds the process (or a test run) open.
setInterval(() => sweep(), SWEEP_INTERVAL_MS).unref();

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

/**
 * The width ffmpeg's `scale=-2:H` will produce: the aspect-preserving width, rounded to the nearest
 * even number. Deriving it saves an ffprobe process spawn per rendition just to read back a
 * dimension we already determined.
 */
export function scaledWidth(srcWidth: number, srcHeight: number, targetHeight: number): number {
  return Math.max(2, Math.round((srcWidth * targetHeight) / srcHeight / 2) * 2);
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
 * The run: download → probe → transcode video renditions → complete. Scheduled through `pump`, and
 * mutates the record in place so `getRun`/the SSE stream see live progress. The downloaded source is
 * *kept* on disk after completion so the MP3 and transcript can be produced on demand later (see
 * `generateAudio` / `generateTranscript`) without re-downloading — until the retention sweep sees it.
 *
 * Renditions are encoded one at a time on purpose. Feeding all three from a single decode
 * (`split` + `filter_complex`) measured ~20% faster in wall clock but used 4.6x the CPU, which trades
 * one run's latency against every other run's throughput — the wrong way round for a shared worker.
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
      const { size } = await stat(outPath);
      renditions.push({
        label: target.label,
        width: scaledWidth(info.width, info.height, target.height),
        height: target.height,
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
    discardArtifacts(record);
  } finally {
    record.completedAt = Date.now();
    record.onTerminal?.(record.stage);
  }
}

export function createRun(
  jobId: string,
  sourceUrl: string,
  onTerminal?: (stage: Stage) => void,
): RunRecord {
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
    onTerminal,
  };
  runs.set(id, record);
  sweep();
  queue.push(record);
  pump();
  return record;
}

// --- On-demand artifact generation ---------------------------------------------------------------
// Produced only when the user asks for them after the run completes, reusing the retained source.
// Each is idempotent (returns the existing artifact) and de-duplicates concurrent requests so a
// double-click doesn't run ffmpeg/Whisper twice.

interface InFlightTask<T> {
  promise: Promise<T>;
  controller: AbortController;
  /** Callers still waiting. When it hits zero everyone disconnected, so we stop the work. */
  waiters: number;
}

const inFlight = new Map<string, InFlightTask<AudioArtifact | TranscriptArtifact>>();

/**
 * Runs `factory` under `key`, collapsing concurrent callers onto one execution. Each caller's
 * request signal is tracked: when the last one disconnects the shared task is aborted rather than
 * left to burn CPU on output nobody is waiting for.
 */
async function dedupe<T extends AudioArtifact | TranscriptArtifact>(
  key: string,
  signal: AbortSignal | undefined,
  factory: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  let task = inFlight.get(key) as InFlightTask<T> | undefined;
  if (!task) {
    const controller = new AbortController();
    const created = { controller, waiters: 0 } as InFlightTask<T>;
    created.promise = factory(controller.signal).finally(() => {
      if (inFlight.get(key) === (created as InFlightTask<AudioArtifact | TranscriptArtifact>)) {
        inFlight.delete(key);
      }
    });
    inFlight.set(key, created as InFlightTask<AudioArtifact | TranscriptArtifact>);
    task = created;
  }

  const active = task;
  active.waiters++;
  const release = () => {
    active.waiters--;
    if (active.waiters === 0) active.controller.abort();
  };

  if (signal?.aborted) {
    release();
    throw new EncodeError("Request cancelled.");
  }
  signal?.addEventListener("abort", release, { once: true });
  try {
    return await active.promise;
  } finally {
    signal?.removeEventListener("abort", release);
  }
}

function requireCompleted(runId: string): RunRecord {
  const record = runs.get(runId);
  if (!record) throw new EncodeError("Run not found.");
  if (record.stage !== "COMPLETED" || !record.result) throw new EncodeError("Run has not finished yet.");
  if (record.artifactsExpired) {
    throw new EncodeError("This run's files have expired — start the encode again to regenerate them.");
  }
  return record;
}

export async function generateAudio(runId: string, signal?: AbortSignal): Promise<AudioArtifact> {
  const record = requireCompleted(runId);
  if (record.result!.audio) return record.result!.audio;
  if (!record.result!.hasAudio) throw new EncodeError("This source has no audio track to extract.");

  return dedupe(`${runId}:audio`, signal, async (taskSignal) => {
    const outPath = join(record.workDir, "audio.mp3");
    await extractAudio({
      input: sourcePath(record),
      output: outPath,
      durationSec: record.durationSec,
      signal: taskSignal,
    });
    const { size } = await stat(outPath);
    const artifact: AudioArtifact = {
      format: "mp3",
      sizeBytes: size,
      downloadUrl: `/api/runs/${runId}/download/audio`,
    };
    record.result!.audio = artifact;
    return artifact;
  });
}

/**
 * Upper bound on how much audio we'll transcribe in one request. whisper-tiny.en on CPU runs at
 * roughly 8-15x realtime, so this has to stay inside the route's `maxDuration` budget — past it the
 * request would be killed mid-inference with nothing to show for the CPU it burned. Failing fast with
 * a reason beats an opaque timeout.
 */
export const MAX_TRANSCRIPT_SOURCE_SEC = 30 * 60;

export async function generateTranscript(
  runId: string,
  signal?: AbortSignal,
): Promise<TranscriptArtifact> {
  const record = requireCompleted(runId);
  if (record.result!.transcript) return record.result!.transcript;
  if (!record.result!.hasAudio) throw new EncodeError("This source has no audio track to transcribe.");
  if (record.durationSec > MAX_TRANSCRIPT_SOURCE_SEC) {
    throw new EncodeError(
      `Transcription is limited to ${Math.round(MAX_TRANSCRIPT_SOURCE_SEC / 60)} minutes of audio; ` +
        `this source is ${Math.round(record.durationSec / 60)} minutes.`,
    );
  }

  return dedupe(`${runId}:transcript`, signal, async (taskSignal) => {
    // 16k mono PCM for Whisper, pre-sized from the probed duration so it isn't copied three times.
    const samples = await decodeToPcm16kMono(sourcePath(record), record.durationSec, taskSignal);
    // Inference itself can't be interrupted once it starts, so check before committing to it.
    if (taskSignal.aborted) throw new EncodeError("Transcription cancelled.");
    const { text, wordCount } = await transcribe(samples);
    await writeFile(join(record.workDir, "transcript.txt"), `${text}\n`, "utf8");
    const artifact: TranscriptArtifact = {
      text,
      wordCount,
      downloadUrl: `/api/runs/${runId}/download/transcript`,
    };
    record.result!.transcript = artifact;
    return artifact;
  });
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
  if (record.artifactsExpired) return null;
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
