import { randomUUID } from "node:crypto";
import type { Job, JobStatus } from "@/types";
import { createRun, getRun, type RunRecord } from "@/server/run-engine";

interface JobRecord {
  id: string;
  title: string;
  sourceUrl: string;
  createdAt: string; // ISO
  latestRunId?: string;
}

const jobs = new Map<string, JobRecord>();

// Job status is derived from its latest run rather than stored redundantly, so the two can never
// drift out of sync.
function deriveStatus(record: JobRecord): JobStatus {
  if (!record.latestRunId) return "NEW";
  const run = getRun(record.latestRunId);
  if (!run) return "NEW";
  if (run.stage === "COMPLETED") return "COMPLETED";
  if (run.stage === "FAILED") return "FAILED";
  return "RUNNING";
}

function toJob(record: JobRecord): Job {
  return { ...record, status: deriveStatus(record) };
}

export function listJobs(): Job[] {
  return [...jobs.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(toJob);
}

export function getJob(id: string): Job | null {
  const record = jobs.get(id);
  return record ? toJob(record) : null;
}

export function createJob(input: { sourceUrl: string; title?: string }): Job {
  const id = `j_${randomUUID().slice(0, 8)}`;
  const sourceUrl = input.sourceUrl.trim();
  const record: JobRecord = {
    id,
    title: input.title?.trim() || deriveTitle(sourceUrl),
    sourceUrl,
    createdAt: new Date().toISOString(),
  };
  jobs.set(id, record);
  return toJob(record);
}

function deriveTitle(sourceUrl: string): string {
  try {
    const path = new URL(sourceUrl).pathname.replace(/\/+$/, "");
    const last = path.split("/").filter(Boolean).pop();
    return last ? decodeURIComponent(last) : "Untitled encode";
  } catch {
    return "Untitled encode";
  }
}

/** Starts a new run for a job and returns the run record, or null if the job doesn't exist. */
export function startRun(jobId: string): RunRecord | null {
  const record = jobs.get(jobId);
  if (!record) return null;
  const run = createRun(jobId, record.sourceUrl);
  record.latestRunId = run.id;
  return run;
}
