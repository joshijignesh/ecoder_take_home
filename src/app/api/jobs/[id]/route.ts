import { getJob } from "@/server/jobs-store";
import { error, json, withAuth } from "@/server/http";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return withAuth(req, () => {
    const job = getJob(id);
    return job ? json(job) : error(404, "Job not found");
  });
}
