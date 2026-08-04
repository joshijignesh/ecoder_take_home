import { createJobSchema } from "@/features/jobs/schemas";
import { createJob, listJobs } from "@/server/jobs-store";
import { json, validationError, withAuth } from "@/server/http";

export async function GET(req: Request) {
  return withAuth(req, () => json(listJobs()));
}

export async function POST(req: Request) {
  return withAuth(req, async () => {
    const body = await req.json().catch(() => null);
    const parsed = createJobSchema.safeParse(body);
    if (!parsed.success) return validationError(parsed.error);

    const job = createJob(parsed.data);
    return json(job, 201);
  });
}
