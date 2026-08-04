"use client";

import { AlertCircle, FileVideo, Loader2 } from "lucide-react";
import { useJobs } from "@/features/jobs/hooks";
import { JobListItem } from "@/features/jobs/components/job-list-item";

export function JobList() {
  const jobs = useJobs();

  if (jobs.isLoading) {
    return (
      <div className="flex items-center gap-2 px-5 py-8 text-sm text-muted">
        <Loader2 className="size-4 animate-spin" aria-hidden />
        Loading jobs…
      </div>
    );
  }

  if (jobs.isError) {
    return (
      <div className="flex items-center justify-between gap-3 px-5 py-6 text-sm">
        <span className="flex items-center gap-2 text-danger-foreground">
          <AlertCircle className="size-4" aria-hidden />
          Couldn’t load jobs.
        </span>
        <button
          onClick={() => jobs.refetch()}
          className="font-medium text-accent-subtle-foreground hover:underline"
        >
          Retry
        </button>
      </div>
    );
  }

  const data = jobs.data ?? [];

  if (data.length === 0) {
    return (
      <div className="flex flex-col items-center gap-2 px-5 py-12 text-center">
        <span className="grid size-10 place-items-center rounded-full bg-surface-muted text-muted">
          <FileVideo className="size-5" aria-hidden />
        </span>
        <p className="text-sm font-medium text-foreground">No jobs yet</p>
        <p className="text-xs text-muted">Create your first encode job above to get started.</p>
      </div>
    );
  }

  return (
    <ul className="divide-y divide-border">
      {data.map((job) => (
        <JobListItem key={job.id} job={job} />
      ))}
    </ul>
  );
}
