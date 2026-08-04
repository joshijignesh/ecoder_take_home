import { generateTranscript, getRunRecord } from "@/server/run-engine";
import { EncodeError } from "@/server/ffmpeg";
import { error, json, withAuth } from "@/server/http";

export const dynamic = "force-dynamic";
// Transcription runs a local Whisper model (and downloads it on first use), so allow a long request.
export const maxDuration = 300;

// On-demand speech-to-text for a completed run. Idempotent and de-duplicated like the audio route.
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return withAuth(req, async () => {
    if (!getRunRecord(id)) return error(404, "Run not found");
    try {
      return json(await generateTranscript(id));
    } catch (e) {
      if (e instanceof EncodeError) return error(409, e.message);
      throw e;
    }
  });
}
