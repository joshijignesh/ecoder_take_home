import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";
import { getArtifactFile } from "@/server/run-engine";
import { error, withAuth } from "@/server/http";

export const dynamic = "force-dynamic";

// Streams a completed run's artifact (a video rendition, the MP3, or the transcript) as an
// attachment. Authenticated with the same bearer header as every other route (the client fetches it
// via the api layer, not a bare <a href>, so the token still travels in a header). `getArtifactFile`
// resolves the key against the run's actual artifacts rather than interpolating it into a path, so
// this can't be used to read arbitrary files.
export async function GET(req: Request, ctx: { params: Promise<{ id: string; label: string }> }) {
  const { id, label } = await ctx.params;
  return withAuth(req, async () => {
    const artifact = getArtifactFile(id, label);
    if (!artifact) return error(404, "Artifact not found");

    let size: number;
    try {
      size = (await stat(artifact.path)).size;
    } catch {
      return error(404, "Artifact file is no longer available");
    }

    const stream = Readable.toWeb(createReadStream(artifact.path)) as ReadableStream<Uint8Array>;
    return new Response(stream, {
      headers: {
        "content-type": artifact.contentType,
        "content-length": String(size),
        "content-disposition": `attachment; filename="${artifact.filename}"`,
        "cache-control": "no-store",
      },
    });
  });
}
