import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";
import { getArtifactFile } from "@/server/run-engine";
import { getDownloadUserId } from "@/server/auth";
import { error } from "@/server/http";

export const dynamic = "force-dynamic";

// Streams a completed run's artifact (a video rendition, the MP3, or the transcript) as an
// attachment. Accepts either the usual bearer header or a scoped, short-lived `?ticket=` minted by
// the sibling `ticket` route — the ticket form is what lets the browser download by navigation and
// stream to disk instead of buffering the whole file in memory. `getArtifactFile` resolves the key
// against the run's actual artifacts rather than interpolating it into a path, so this can't be used
// to read arbitrary files.
export async function GET(req: Request, ctx: { params: Promise<{ id: string; label: string }> }) {
  const { id, label } = await ctx.params;
  if (!getDownloadUserId(req, id, label)) return error(401, "Not authenticated");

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
}
