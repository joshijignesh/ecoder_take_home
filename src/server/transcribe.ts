import { join } from "node:path";
import { env, pipeline } from "@huggingface/transformers";
import { EncodeError } from "@/server/ffmpeg";

// Cache downloaded models in a project-local, gitignored dir so they persist across restarts instead
// of being re-fetched every run. Models come from the HF hub, not a bundled local path.
env.cacheDir = join(process.cwd(), ".models");
env.allowLocalModels = false;

// whisper-tiny.en: ~40MB, English-only, fastest to download and run on CPU. Swap for `whisper-base.en`
// (~140MB, more accurate) if quality matters more than latency.
const MODEL = "Xenova/whisper-tiny.en";

// Minimal shape of the ASR pipeline call — avoids fighting the library's broad generic types while
// keeping the project's no-`any` rule.
type AsrPipeline = (
  audio: Float32Array,
  options?: Record<string, unknown>,
) => Promise<{ text?: string } | Array<{ text?: string }>>;

// Load the model once and reuse it across runs (loading is the expensive part). A failed load isn't
// cached, so a later run can retry (e.g. after transient network trouble on first download).
let modelPromise: Promise<unknown> | null = null;
function loadModel(): Promise<unknown> {
  if (!modelPromise) {
    modelPromise = pipeline("automatic-speech-recognition", MODEL).catch((e) => {
      modelPromise = null;
      throw e;
    });
  }
  return modelPromise;
}

export interface TranscriptResult {
  text: string;
  wordCount: number;
}

/** Transcribes 16 kHz mono PCM samples to text using a local Whisper model (no API, no key). */
export async function transcribe(samples: Float32Array): Promise<TranscriptResult> {
  let asr: AsrPipeline;
  try {
    asr = (await loadModel()) as AsrPipeline;
  } catch (e) {
    throw new EncodeError(
      `Transcription unavailable: could not load the speech model (${(e as Error).message}).`,
    );
  }

  let output: Awaited<ReturnType<AsrPipeline>>;
  try {
    // chunk_length_s lets Whisper handle audio longer than its 30s context window.
    output = await asr(samples, { chunk_length_s: 30, stride_length_s: 5, return_timestamps: false });
  } catch (e) {
    throw new EncodeError(`Transcription failed: ${(e as Error).message}`);
  }

  const raw = Array.isArray(output)
    ? output.map((o) => o.text ?? "").join(" ")
    : (output.text ?? "");
  const text = raw.replace(/\s+/g, " ").trim();
  const wordCount = text ? text.split(" ").length : 0;
  return { text, wordCount };
}
