import type { LucideIcon } from "lucide-react";
import {
  CircleCheck,
  CircleX,
  Clock,
  Download,
  FileVideo,
  Loader2,
  Package,
  ScanSearch,
} from "lucide-react";
import { cn } from "@/utils/cn";
import type { JobStatus, Stage } from "@/types";

type Tone = "neutral" | "accent" | "success" | "danger";

interface BadgeConfig {
  label: string;
  icon: LucideIcon;
  tone: Tone;
  spin?: boolean;
}

const CONFIG: Record<JobStatus | Stage, BadgeConfig> = {
  NEW: { label: "New", icon: Clock, tone: "neutral" },
  RUNNING: { label: "Running", icon: Loader2, tone: "accent", spin: true },
  QUEUED: { label: "Queued", icon: Clock, tone: "neutral" },
  DOWNLOADING: { label: "Downloading", icon: Download, tone: "accent" },
  PROBING: { label: "Probing", icon: ScanSearch, tone: "accent" },
  TRANSCODING: { label: "Transcoding", icon: FileVideo, tone: "accent" },
  PACKAGING: { label: "Packaging", icon: Package, tone: "accent" },
  COMPLETED: { label: "Completed", icon: CircleCheck, tone: "success" },
  FAILED: { label: "Failed", icon: CircleX, tone: "danger" },
};

const TONE_STYLES: Record<Tone, string> = {
  neutral: "bg-surface-muted text-muted-strong border-border",
  accent: "bg-accent-subtle text-accent-subtle-foreground border-transparent",
  success: "bg-success-subtle text-success-foreground border-success-border",
  danger: "bg-danger-subtle text-danger-foreground border-danger-border",
};

export function StatusBadge({ value }: { value: JobStatus | Stage }) {
  const config = CONFIG[value];
  const Icon = config.icon;

  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium",
        TONE_STYLES[config.tone],
      )}
    >
      <Icon className={cn("size-3.5", config.spin && "animate-spin")} aria-hidden />
      {config.label}
    </span>
  );
}
