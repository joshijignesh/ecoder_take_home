import { startRunSchema } from "@/features/runs/schemas";
import { getJob, startRun } from "@/server/jobs-store";
import { error, json, validationError, withAuth } from "@/server/http";

export async function POST(req: Request) {
  return withAuth(req, async () => {
    const body = await req.json().catch(() => null);
    const parsed = startRunSchema.safeParse(body);
    if (!parsed.success) return validationError(parsed.error);

    if (!getJob(parsed.data.jobId)) return error(404, "Job not found");

    const run = startRun(parsed.data.jobId);
    if (!run) return error(404, "Job not found");

    return json({ runId: run.id }, 201);
  });
}
