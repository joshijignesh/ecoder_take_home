import { spawn } from "node:child_process";
import { execFile } from "node:child_process";
import { createWriteStream } from "node:fs";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import ffmpegStatic from "ffmpeg-static";
import ffprobeStatic from "ffprobe-static";

// Bundled binaries (ffmpeg-static / ffprobe-static) — no system install required.
const FFMPEG = ffmpegStatic as unknown as string | null;
const FFPROBE = (ffprobeStatic as { path?: string }).path ?? null;

if (!FFMPEG || !FFPROBE) {
  throw new Error("ffmpeg/ffprobe binaries are missing — reinstall ffmpeg-static and ffprobe-static.");
}

const execFileAsync = promisify(execFile);

/** Hard cap on how much source media we'll pull down, so a bad URL can't fill the disk. */
export const MAX_SOURCE_BYTES = 500 * 1024 * 1024; // 500 MB

/** Minimum bytes between download-progress callbacks (see `downloadSource`). */
const PROGRESS_REPORT_BYTES = 1024 * 1024; // 1 MB

/** Sample rate Whisper expects; also the unit for pre-sizing the PCM buffer. */
const PCM_SAMPLE_RATE = 16_000;

/**
 * A failure with a message that's safe to surface to the user verbatim (as `EncodeRun.error`).
 * Anything thrown that *isn't* an EncodeError is treated as an unexpected internal error.
 */
export class EncodeError extends Error {}

export interface ProbeInfo {
  durationSec: number;
  hasVideo: boolean;
  width: number; // 0 when the source has no video stream
  height: number;
  videoCodec: string | null;
  audioCodec: string | null;
}

/**
 * Downloads `url` to `destPath`, streaming to disk (never buffering the whole file in memory) and
 * enforcing the size cap. Reports bytes received so the engine can show real download progress.
 * This is the first place a bad source fails fast — 404s, unreachable hosts, oversized files.
 */
export async function downloadSource(
  url: string,
  destPath: string,
  onProgress?: (received: number, total: number | null) => void,
  signal?: AbortSignal,
): Promise<number> {
  let res: Response;
  try {
    res = await fetch(url, { signal, redirect: "follow" });
  } catch (e) {
    throw new EncodeError(`Download failed: could not reach the source (${(e as Error).message}).`);
  }
  if (!res.ok) throw new EncodeError(`Download failed: source returned HTTP ${res.status}.`);
  if (!res.body) throw new EncodeError("Download failed: the source returned an empty response.");

  const header = res.headers.get("content-length");
  const total = header ? Number(header) : null;
  if (total && total > MAX_SOURCE_BYTES) {
    throw new EncodeError(
      `Download failed: source is ${mib(total)} MB, over the ${mib(MAX_SOURCE_BYTES)} MB limit.`,
    );
  }

  let received = 0;
  let lastReported = 0;
  const source = Readable.fromWeb(res.body as Parameters<typeof Readable.fromWeb>[0]);
  source.on("data", (chunk: Buffer) => {
    received += chunk.length;
    if (received > MAX_SOURCE_BYTES) {
      source.destroy(new EncodeError(`Download failed: source exceeded the ${mib(MAX_SOURCE_BYTES)} MB limit.`));
      return;
    }
    // Throttled: a 500 MB body arrives in ~8k chunks, but the progress bar only moves in whole
    // percent. Reporting every chunk is thousands of wasted `setProgress` calls per download.
    if (received - lastReported >= PROGRESS_REPORT_BYTES) {
      lastReported = received;
      onProgress?.(received, total);
    }
  });

  await pipeline(source, createWriteStream(destPath));
  if (received === 0) throw new EncodeError("Download failed: source file was empty.");
  return received;
}

/**
 * Inspects a media file with ffprobe. Throws an EncodeError (fail-fast, at PROBING) when the source
 * isn't a readable container or has no usable duration — faults a real encoder catches the moment it
 * opens the file. It does *not* require a video stream: whether that matters depends on the requested
 * outputs (a transcript can come from an audio-only source), so the run engine enforces that.
 */
export async function probe(filePath: string): Promise<ProbeInfo> {
  let stdout: string;
  try {
    ({ stdout } = await execFileAsync(FFPROBE!, [
      "-v", "error",
      "-print_format", "json",
      "-show_format",
      "-show_streams",
      filePath,
    ]));
  } catch (e) {
    throw new EncodeError(`Probe failed: source is not a readable media container (${firstLine((e as Error).message)}).`);
  }

  const data = JSON.parse(stdout) as {
    streams?: Array<{ codec_type?: string; codec_name?: string; width?: number; height?: number; duration?: string }>;
    format?: { duration?: string };
  };
  const streams = data.streams ?? [];
  const video = streams.find((s) => s.codec_type === "video");
  const audio = streams.find((s) => s.codec_type === "audio");

  const durationSec = Number(data.format?.duration ?? video?.duration ?? audio?.duration);
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    throw new EncodeError("Probe failed: could not determine the media duration.");
  }

  let width = 0;
  let height = 0;
  if (video) {
    width = Number(video.width);
    height = Number(video.height);
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
      throw new EncodeError("Probe failed: the video stream has no valid dimensions.");
    }
  }

  return {
    durationSec,
    hasVideo: Boolean(video),
    width,
    height,
    videoCodec: video ? (video.codec_name ?? "unknown") : null,
    audioCodec: audio ? (audio.codec_name ?? "unknown") : null,
  };
}

export interface TranscodeOptions {
  input: string;
  output: string;
  /** Target output height in px; width is derived from the source aspect ratio (kept even). */
  height: number;
  /** Source duration, used to turn ffmpeg's elapsed output-time into a 0–1 fraction. */
  durationSec: number;
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
}

/**
 * Runs an ffmpeg command that writes to a file, parsing `-progress` output into a 0–1 fraction.
 * Shared by video transcoding and audio extraction. `label` names the operation in error messages.
 */
function runFfmpeg(
  args: string[],
  label: string,
  durationSec: number,
  onProgress?: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const proc = spawn(FFMPEG!, args, { signal });
    let stderrTail = "";

    proc.stdout.on("data", (buf: Buffer) => {
      // `-progress` emits repeated `key=value` blocks; out_time_us is microseconds encoded so far.
      const matches = buf.toString().matchAll(/out_time_us=(\d+)/g);
      let latest: string | undefined;
      for (const m of matches) latest = m[1];
      if (latest && onProgress && durationSec > 0) {
        onProgress(Math.min(1, Number(latest) / 1_000_000 / durationSec));
      }
    });
    proc.stderr.on("data", (buf: Buffer) => {
      stderrTail = (stderrTail + buf.toString()).slice(-4000);
    });

    proc.on("error", (err) => {
      reject(new EncodeError(signal?.aborted ? `${label} cancelled.` : `${label} failed: ${err.message}`));
    });
    proc.on("close", (code) => {
      if (code === 0) {
        onProgress?.(1);
        resolve();
      } else if (signal?.aborted) {
        reject(new EncodeError(`${label} cancelled.`));
      } else {
        reject(new EncodeError(`${label} failed: ${lastMeaningfulLine(stderrTail)}`));
      }
    });
  });
}

/**
 * Re-encodes `input` into a single rendition: H.264 video (scaled to `height`, aspect preserved) +
 * AAC audio. Real transcoding of both streams — the audio track is genuinely re-encoded, not copied.
 * A non-zero exit becomes an EncodeError carrying ffmpeg's own diagnostic (this is where a corrupt
 * mid-stream frame surfaces).
 */
export function transcode(opts: TranscodeOptions): Promise<void> {
  const { input, output, height, durationSec, onProgress, signal } = opts;
  const args = [
    "-hide_banner",
    "-nostdin",
    "-i", input,
    // scale=-2:H keeps the aspect ratio and forces an even width (required by yuv420p / H.264).
    "-vf", `scale=-2:${height}`,
    "-c:v", "libx264",
    "-preset", "veryfast",
    "-crf", "23",
    "-pix_fmt", "yuv420p",
    "-c:a", "aac",
    "-b:a", "128k",
    "-movflags", "+faststart",
    "-progress", "pipe:1",
    "-nostats",
    "-y",
    output,
  ];
  return runFfmpeg(args, "Transcode", durationSec, onProgress, signal);
}

/** Extracts the audio track as an MP3 (192kbps, video discarded via `-vn`). */
export function extractAudio(opts: {
  input: string;
  output: string;
  durationSec: number;
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
}): Promise<void> {
  const args = [
    "-hide_banner",
    "-nostdin",
    "-i", opts.input,
    "-vn",
    "-c:a", "libmp3lame",
    "-b:a", "192k",
    "-progress", "pipe:1",
    "-nostats",
    "-y",
    opts.output,
  ];
  return runFfmpeg(args, "Audio extraction", opts.durationSec, opts.onProgress, opts.signal);
}

/**
 * Decodes the source's audio to the raw format Whisper expects: 16 kHz mono 32-bit float PCM, as a
 * single Float32Array. (Whisper models are trained on 16 kHz mono; in Node there's no Web Audio API
 * to do this decode, so we lean on ffmpeg.)
 */
export function decodeToPcm16kMono(
  input: string,
  durationSec: number,
  signal?: AbortSignal,
): Promise<Float32Array> {
  return new Promise<Float32Array>((resolve, reject) => {
    const proc = spawn(
      FFMPEG!,
      ["-hide_banner", "-nostdin", "-i", input, "-ar", String(PCM_SAMPLE_RATE), "-ac", "1", "-f", "f32le", "pipe:1"],
      { signal },
    );

    // Pre-size the output from the probed duration (with slack for container rounding) and fill it
    // as chunks arrive. The naive version — collect chunks, `Buffer.concat`, then `.slice()` to
    // realign — holds three copies of the PCM at once, which is ~690 MB for an hour of audio
    // (16 kHz x 4 bytes = 230 MB/hour). This holds one.
    let samples = new Float32Array(Math.ceil((Math.max(0, durationSec) + 2) * PCM_SAMPLE_RATE));
    let count = 0;
    // f32le samples are 4 bytes, but chunk boundaries don't respect that — hold the remainder over.
    let carry: Buffer | null = null;
    let stderrTail = "";

    const append = (view: Float32Array) => {
      if (count + view.length > samples.length) {
        const grown = new Float32Array(Math.max(samples.length * 2, count + view.length));
        grown.set(samples.subarray(0, count));
        samples = grown;
      }
      samples.set(view, count);
      count += view.length;
    };

    proc.stdout.on("data", (chunk: Buffer) => {
      const buf = carry ? Buffer.concat([carry, chunk]) : chunk;
      const usable = buf.length - (buf.length % 4);
      carry = usable < buf.length ? Buffer.from(buf.subarray(usable)) : null;
      if (usable === 0) return;

      if ((buf.byteOffset & 3) === 0) {
        // Already 4-byte aligned — read it as Float32 in place, no per-sample work.
        append(new Float32Array(buf.buffer, buf.byteOffset, usable / 4));
      } else {
        const view = new Float32Array(usable / 4);
        for (let i = 0; i < view.length; i++) view[i] = buf.readFloatLE(i * 4);
        append(view);
      }
    });
    proc.stderr.on("data", (c: Buffer) => (stderrTail = (stderrTail + c.toString()).slice(-4000)));
    proc.on("error", (err) => {
      reject(new EncodeError(signal?.aborted ? "Audio decode cancelled." : `Audio decode failed: ${err.message}`));
    });
    proc.on("close", (code) => {
      if (code !== 0) {
        return reject(new EncodeError(signal?.aborted ? "Audio decode cancelled." : `Audio decode failed: ${lastMeaningfulLine(stderrTail)}`));
      }
      if (count === 0) return reject(new EncodeError("Audio decode failed: source has no decodable audio."));
      // subarray is a view, not a copy — the trailing slack costs nothing to leave in place.
      resolve(count === samples.length ? samples : samples.subarray(0, count));
    });
  });
}

function mib(bytes: number): number {
  return Math.round(bytes / 1024 / 1024);
}

function firstLine(text: string): string {
  return text.split("\n")[0]?.trim() || text.trim();
}

/** Pulls the most informative trailing line out of ffmpeg's stderr for an error message. */
function lastMeaningfulLine(stderr: string): string {
  const lines = stderr
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  return lines.length ? lines[lines.length - 1] : "source stream is corrupt or unreadable.";
}
