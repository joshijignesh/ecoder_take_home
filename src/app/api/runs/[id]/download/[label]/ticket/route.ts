import { getArtifactFile } from "@/server/run-engine";
import { issueDownloadTicket } from "@/server/auth";
import { error, json, withAuth } from "@/server/http";

export const dynamic = "force-dynamic";

/**
 * Exchanges the caller's bearer token for a short-lived, single-artifact download ticket.
 *
 * The client then navigates straight to the download URL with `?ticket=…`, so the browser streams
 * the file to disk itself. The alternative — fetching the artifact through the api layer to attach an
 * Authorization header — buffers the entire response in memory as a Blob first, which for a 180 MB
 * rendition means 180 MB of browser heap before a single byte is saved.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string; label: string }> }) {
  const { id, label } = await ctx.params;
  return withAuth(req, (userId) => {
    if (!getArtifactFile(id, label)) return error(404, "Artifact not found");
    const ticket = issueDownloadTicket(userId, id, label);
    return json({ url: `/api/runs/${id}/download/${label}?ticket=${encodeURIComponent(ticket)}` });
  });
}
