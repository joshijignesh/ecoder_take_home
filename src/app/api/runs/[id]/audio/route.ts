import { generateAudio, getRunRecord } from "@/server/run-engine";
import { EncodeError } from "@/server/ffmpeg";
import { error, json, withAuth } from "@/server/http";

export const dynamic = "force-dynamic";

// On-demand MP3 extraction for a completed run. Idempotent — the engine returns the existing artifact
// if it's already been generated, and de-duplicates concurrent requests.
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return withAuth(req, async () => {
    if (!getRunRecord(id)) return error(404, "Run not found");
    try {
      // req.signal so an abandoned request stops ffmpeg instead of encoding for nobody.
      return json(await generateAudio(id, req.signal));
    } catch (e) {
      if (e instanceof EncodeError) return error(409, e.message);
      throw e;
    }
  });
}
