import { getRun } from "@/server/run-engine";
import { error, json, withAuth } from "@/server/http";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return withAuth(req, () => {
    const run = getRun(id);
    return run ? json(run) : error(404, "Run not found");
  });
}
