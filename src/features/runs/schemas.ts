import { z } from "zod";

export const startRunSchema = z.object({
  jobId: z.string().min(1, "jobId is required"),
});
export type StartRunInput = z.infer<typeof startRunSchema>;
