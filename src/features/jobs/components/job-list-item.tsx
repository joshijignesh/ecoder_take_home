import Link from "next/link";
import { ChevronRight, FileVideo } from "lucide-react";
import type { Job } from "@/types";
import { StatusBadge } from "@/components/ui/status-badge";

export function JobListItem({ job }: { job: Job }) {
  return (
    <li>
      <Link
        href={`/jobs/${job.id}`}
        className="group flex items-center gap-4 px-5 py-4 transition-colors hover:bg-surface-muted"
      >
        <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-surface-muted text-muted">
          <FileVideo className="size-5" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-foreground">{job.title}</p>
          <p className="truncate text-xs text-muted">{job.sourceUrl}</p>
        </div>
        <StatusBadge value={job.status} />
        <ChevronRight
          className="size-4 shrink-0 text-muted transition-transform group-hover:translate-x-0.5"
          aria-hidden
        />
      </Link>
    </li>
  );
}
