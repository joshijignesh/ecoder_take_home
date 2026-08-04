// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import ffmpegStatic from "ffmpeg-static";
import {
  generateAudio,
  generateTranscript,
  getArtifactFile,
  runToCompletion,
  selectRenditions,
} from "@/server/run-engine";

const execFileAsync = promisify(execFile);
const FFMPEG = ffmpegStatic as unknown as string;
const JFK_URL = "https://huggingface.co/datasets/Xenova/transformers.js-docs/resolve/main/jfk.wav";

describe("selectRenditions", () => {
  it("only downscales — a 720p source yields 720p + 480p, never a fabricated 1080p", () => {
    expect(selectRenditions(720).map((r) => r.label)).toEqual(["720p", "480p"]);
  });

  it("includes every ladder rung for a tall source", () => {
    expect(selectRenditions(2160).map((r) => r.label)).toEqual(["1080p", "720p", "480p"]);
  });

  it("emits a single source-height rendition when the source is below the smallest rung", () => {
    expect(selectRenditions(360)).toEqual([{ label: "360p", height: 360 }]);
  });

  it("rounds an odd source height down to an even number (H.264 requires even dimensions)", () => {
    expect(selectRenditions(361)).toEqual([{ label: "360p", height: 360 }]);
  });
});

// End-to-end against the real bundled ffmpeg (+ local Whisper). We synthesize clips, serve them over
// loopback, and run the actual pipeline + on-demand generators — no mocking.
describe("run pipeline + on-demand artifacts (real ffmpeg + whisper)", () => {
  const runIds: string[] = [];
  let scratch: string;
  let server: Server;
  let baseUrl: string;
  let hasSpeechClip = false;

  beforeAll(async () => {
    scratch = await mkdtemp(join(tmpdir(), "encodr-test-"));
    const files: Record<string, Buffer> = {
      "/not-video.mp4": Buffer.from("plain text, definitely not a media container"),
    };

    // A 1s 640x480 clip with a 440Hz tone — real video + audio streams (no speech).
    const clipPath = join(scratch, "clip.mp4");
    await execFileAsync(FFMPEG, [
      "-f", "lavfi", "-i", "testsrc=duration=1:size=640x480:rate=15",
      "-f", "lavfi", "-i", "sine=frequency=440:duration=1",
      "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", "-y", clipPath,
    ]);
    files["/clip.mp4"] = await readFile(clipPath);

    // A silent (video-only) clip, to exercise the "no audio track" gating.
    const silentPath = join(scratch, "silent.mp4");
    await execFileAsync(FFMPEG, [
      "-f", "lavfi", "-i", "testsrc=duration=1:size=320x240:rate=15",
      "-c:v", "libx264", "-pix_fmt", "yuv420p", "-y", silentPath,
    ]);
    files["/silent.mp4"] = await readFile(silentPath);

    // A real speech clip (JFK) muxed into an mp4, for the transcript test. Network-gated.
    try {
      const res = await fetch(JFK_URL);
      if (res.ok) {
        const wavPath = join(scratch, "jfk.wav");
        await writeFile(wavPath, Buffer.from(await res.arrayBuffer()));
        const jfkPath = join(scratch, "jfk.mp4");
        await execFileAsync(FFMPEG, [
          "-f", "lavfi", "-i", "color=c=black:s=320x240:r=5",
          "-i", wavPath,
          "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", "-y", jfkPath,
        ]);
        files["/jfk.mp4"] = await readFile(jfkPath);
        hasSpeechClip = true;
      }
    } catch {
      hasSpeechClip = false;
    }

    server = createServer((req, res) => {
      const body = files[req.url ?? ""];
      if (!body) {
        res.statusCode = 404;
        res.end("not found");
        return;
      }
      res.setHeader("content-type", "video/mp4");
      res.setHeader("content-length", String(body.length));
      res.end(body);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    baseUrl = `http://127.0.0.1:${port}`;
  }, 120_000);

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(scratch, { recursive: true, force: true });
    await Promise.all(
      runIds.map((id) => rm(join(tmpdir(), "encodr-runs", id), { recursive: true, force: true })),
    );
  });

  it("transcodes video renditions and reports that the source has audio", async () => {
    const run = await runToCompletion("j_int", `${baseUrl}/clip.mp4`);
    runIds.push(run.id);

    expect(run.stage).toBe("COMPLETED");
    expect(run.progressPct).toBe(100);
    expect(run.result?.renditions).toHaveLength(1);
    const [only] = run.result!.renditions;
    expect(only.label).toBe("480p");
    expect(only.width).toBe(640);
    expect(getArtifactFile(run.id, "480p")?.contentType).toBe("video/mp4");
    expect(run.result?.hasAudio).toBe(true);
    // Not generated until asked for:
    expect(run.result?.audio).toBeUndefined();
    expect(getArtifactFile(run.id, "audio")).toBeNull();
  }, 60_000);

  it("extracts an MP3 on demand, idempotently", async () => {
    const run = await runToCompletion("j_int", `${baseUrl}/clip.mp4`);
    runIds.push(run.id);

    const audio = await generateAudio(run.id);
    expect(audio.format).toBe("mp3");
    expect(audio.sizeBytes).toBeGreaterThan(0);
    expect(getArtifactFile(run.id, "audio")?.contentType).toBe("audio/mpeg");
    // Second call returns the same artifact without re-extracting.
    expect(await generateAudio(run.id)).toEqual(audio);
  }, 60_000);

  it("rejects on-demand audio/transcript when the source has no audio track", async () => {
    const run = await runToCompletion("j_int", `${baseUrl}/silent.mp4`);
    runIds.push(run.id);

    expect(run.stage).toBe("COMPLETED");
    expect(run.result?.hasAudio).toBe(false);
    await expect(generateAudio(run.id)).rejects.toThrow(/no audio track/i);
    await expect(generateTranscript(run.id)).rejects.toThrow(/no audio track/i);
  }, 60_000);

  it("transcribes speech to text on demand with local Whisper", async (ctx) => {
    if (!hasSpeechClip) ctx.skip(); // no network to fetch the sample — skip rather than fail
    const run = await runToCompletion("j_int", `${baseUrl}/jfk.mp4`);
    runIds.push(run.id);

    const transcript = await generateTranscript(run.id);
    expect(transcript.text.toLowerCase()).toMatch(/country/); // "...do for your country"
    expect(transcript.wordCount).toBeGreaterThan(5);
    expect(getArtifactFile(run.id, "transcript")?.contentType).toMatch(/text\/plain/);
  }, 120_000);

  it("fails fast during DOWNLOADING for an unreachable source (HTTP 404)", async () => {
    const run = await runToCompletion("j_int", `${baseUrl}/missing.mp4`);
    runIds.push(run.id);

    expect(run.stage).toBe("FAILED");
    expect(run.error).toMatch(/download failed/i);
    expect(run.result).toBeUndefined();
  }, 30_000);

  it("fails during PROBING when the source isn't a real media container", async () => {
    const run = await runToCompletion("j_int", `${baseUrl}/not-video.mp4`);
    runIds.push(run.id);

    expect(run.stage).toBe("FAILED");
    expect(run.error).toMatch(/probe failed/i);
  }, 30_000);
});
