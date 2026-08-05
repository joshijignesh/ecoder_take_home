import { randomUUID } from "node:crypto";
import type { Job, JobStatus, Stage } from "@/types";
import { createRun, getRun, type RunRecord } from "@/server/run-engine";

interface JobRecord {
  id: string;
  title: string;
  sourceUrl: string;
  createdAt: string; // ISO
  latestRunId?: string;
  /**
   * The outcome of the latest run, recorded when it finished. Only consulted once the run record
   * itself has been evicted by the engine's retention sweep — without it an hours-old completed job
   * would silently read back as NEW.
   */
  lastRunStatus?: JobStatus;
}

const jobs = new Map<string, JobRecord>();

function statusFromStage(stage: Stage): JobStatus {
  if (stage === "COMPLETED") return "COMPLETED";
  if (stage === "FAILED") return "FAILED";
  return "RUNNING";
}

// Job status is derived from its latest run rather than stored redundantly, so the two can never
// drift out of sync — falling back to the recorded outcome only once the run has been swept.
function deriveStatus(record: JobRecord): JobStatus {
  if (!record.latestRunId) return "NEW";
  const run = getRun(record.latestRunId);
  if (!run) return record.lastRunStatus ?? "NEW";
  return statusFromStage(run.stage);
}

function toJob(record: JobRecord): Job {
  const { lastRunStatus: _cached, ...job } = record;
  return { ...job, status: deriveStatus(record) };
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
  const run = createRun(jobId, record.sourceUrl, (stage) => {
    record.lastRunStatus = statusFromStage(stage);
  });
  record.latestRunId = run.id;
  record.lastRunStatus = "RUNNING";
  return run;
}
