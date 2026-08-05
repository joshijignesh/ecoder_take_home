"use client";

import { useCallback, useState } from "react";
import { AudioLines, CircleCheck, Clock, Download, FileText, Loader2, TriangleAlert } from "lucide-react";
import type { AudioArtifact, EncodeResult, TranscriptArtifact } from "@/types";
import { downloadFile } from "@/services/api";
import { generateAudio, generateTranscript } from "@/features/runs/hooks/use-runs";
import { formatDuration, formatFileSize } from "@/utils/format";

export function RunResults({ runId, result }: { runId: string; result: EncodeResult }) {
  // Artifacts generated on demand after the run. Seeded from the result in case they already exist.
  const [audio, setAudio] = useState<AudioArtifact | undefined>(result.audio);
  const [transcript, setTranscript] = useState<TranscriptArtifact | undefined>(result.transcript);
  const [busy, setBusy] = useState<"audio" | "transcript" | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [downloading, setDownloading] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  const handleDownload = useCallback(
    async (label: string) => {
      setDownloadError(null);
      setDownloading(label);
      try {
        // Resolves as soon as the browser takes over the transfer — it streams the file to disk
        // itself, so this doesn't stay pending for the length of the download.
        await downloadFile(runId, label);
      } catch {
        setDownloadError(`Couldn't start the ${label} download. Please try again.`);
      } finally {
        setDownloading(null);
      }
    },
    [runId],
  );

  async function extractAudio() {
    setActionError(null);
    setBusy("audio");
    try {
      setAudio(await generateAudio(runId));
    } catch {
      setActionError("Couldn't extract the MP3. Please try again.");
    } finally {
      setBusy(null);
    }
  }

  async function makeTranscript() {
    setActionError(null);
    setBusy("transcript");
    try {
      setTranscript(await generateTranscript(runId));
    } catch {
      setActionError("Couldn't generate the transcript. Please try again.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="overflow-hidden rounded-xl border border-success-border bg-surface shadow-sm">
      <div className="flex items-center gap-3 border-b border-success-border bg-success-subtle px-5 py-4">
        <span
          className="grid size-9 shrink-0 place-items-center rounded-lg bg-success/10 text-success-foreground [&>svg]:size-4.5"
          aria-hidden
        >
          <CircleCheck />
        </span>
        <div>
          <p className="text-sm font-semibold text-success-foreground">Encode complete</p>
          <p className="mt-0.5 flex items-center gap-1.5 text-xs text-success-foreground/90">
            <Clock className="size-3.5" aria-hidden />
            Source duration {formatDuration(result.durationSec)} · {result.renditions.length} renditions
          </p>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-border text-xs uppercase tracking-wide text-muted">
              <th className="px-5 py-2.5 font-medium">Rendition</th>
              <th className="px-5 py-2.5 font-medium">Resolution</th>
              <th className="px-5 py-2.5 text-right font-medium">Size</th>
              <th className="px-5 py-2.5 text-right font-medium">
                <span className="sr-only">Download</span>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {result.renditions.map((rendition) => (
              <tr key={rendition.label} className="transition-colors hover:bg-surface-muted">
                <td className="px-5 py-3 font-medium text-foreground">{rendition.label}</td>
                <td className="px-5 py-3 font-mono text-xs tabular-nums text-muted-strong">
                  {rendition.width}×{rendition.height}
                </td>
                <td className="px-5 py-3 text-right font-mono text-xs tabular-nums text-muted-strong">
                  {formatFileSize(rendition.sizeBytes)}
                </td>
                <td className="px-5 py-3 text-right">
                  <DownloadButton
                    label={rendition.label}
                    pending={downloading === rendition.label}
                    onDownload={handleDownload}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* On-demand: extract MP3 */}
      <div className="flex items-center justify-between gap-3 border-t border-border px-5 py-3">
        <span className="flex items-center gap-2 text-sm font-medium text-foreground [&>svg]:size-4 [&>svg]:text-muted">
          <AudioLines aria-hidden />
          Audio (MP3)
          {audio ? (
            <span className="font-mono text-xs font-normal tabular-nums text-muted-strong">
              {formatFileSize(audio.sizeBytes)}
            </span>
          ) : null}
        </span>
        {!result.hasAudio ? (
          <span className="text-xs text-muted">No audio track in source</span>
        ) : audio ? (
          <DownloadButton label="audio" pending={downloading === "audio"} onDownload={handleDownload} />
        ) : (
          <ActionButton onClick={extractAudio} busy={busy === "audio"} disabled={busy !== null} label="Extract MP3" />
        )}
      </div>

      {/* On-demand: speech-to-text */}
      <div className="border-t border-border px-5 py-4">
        <div className="flex items-center justify-between gap-3">
          <span className="flex items-center gap-2 text-sm font-medium text-foreground [&>svg]:size-4 [&>svg]:text-muted">
            <FileText aria-hidden />
            Transcript
            {transcript ? (
              <span className="text-xs font-normal text-muted">{transcript.wordCount} words</span>
            ) : null}
          </span>
          {!result.hasAudio ? (
            <span className="text-xs text-muted">No audio track in source</span>
          ) : transcript ? (
            <DownloadButton
              label="transcript"
              pending={downloading === "transcript"}
              onDownload={handleDownload}
            />
          ) : (
            <ActionButton
              onClick={makeTranscript}
              busy={busy === "transcript"}
              disabled={busy !== null}
              label="Audio → Text"
            />
          )}
        </div>
        {busy === "transcript" ? (
          <p className="mt-2 text-xs text-muted">Transcribing with Whisper — the first run downloads the model…</p>
        ) : null}
        {transcript ? (
          transcript.text ? (
            <p className="mt-2 max-h-40 overflow-y-auto whitespace-pre-wrap rounded-lg bg-surface-muted p-3 text-sm leading-relaxed text-muted-strong">
              {transcript.text}
            </p>
          ) : (
            <p className="mt-2 text-sm text-muted">No speech was detected in the audio.</p>
          )
        ) : null}
      </div>

      {actionError ? <Banner message={actionError} /> : null}
      {downloadError ? <Banner message={downloadError} /> : null}

      {result.warnings.length > 0 ? (
        <div className="border-t border-border bg-surface-muted px-5 py-3">
          <ul className="space-y-1.5">
            {result.warnings.map((warning, index) => (
              <li key={index} className="flex items-start gap-2 text-xs text-warning-foreground">
                <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                <span>{warning}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

// Declared at module scope, not inside RunResults. A component defined in the render body is a new
// component *type* on every render, so React unmounts and remounts the whole button subtree on each
// state change instead of updating it — losing focus and DOM state along the way.
function DownloadButton({
  label,
  pending,
  onDownload,
}: {
  label: string;
  pending: boolean;
  onDownload: (label: string) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onDownload(label)}
      disabled={pending}
      className="inline-flex items-center gap-1.5 rounded-md border border-border px-2.5 py-1.5 text-xs font-medium text-muted-strong transition-colors hover:bg-surface-muted hover:text-foreground disabled:opacity-50 [&>svg]:size-3.5"
    >
      {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Download aria-hidden />}
      {pending ? "Starting…" : "Download"}
    </button>
  );
}

function ActionButton({
  onClick,
  busy,
  disabled,
  label,
}: {
  onClick: () => void;
  busy: boolean;
  disabled: boolean;
  label: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="inline-flex items-center gap-1.5 rounded-md bg-accent px-2.5 py-1.5 text-xs font-medium text-accent-foreground transition-colors hover:bg-accent-hover disabled:opacity-50 [&>svg]:size-3.5"
    >
      {busy ? <Loader2 className="animate-spin" aria-hidden /> : null}
      {busy ? "Working…" : label}
    </button>
  );
}

function Banner({ message }: { message: string }) {
  return (
    <div className="flex items-start gap-2 border-t border-danger-border bg-danger-subtle px-5 py-3 text-xs text-danger-foreground">
      <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
      <span>{message}</span>
    </div>
  );
}
