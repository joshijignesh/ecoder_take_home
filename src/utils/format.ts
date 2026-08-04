export function formatDuration(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = Math.round(totalSeconds % 60);
  if (minutes === 0) return `${seconds}s`;
  return `${minutes}m ${seconds}s`;
}

export function formatFileSize(sizeBytes: number): string {
  const KB = 1024;
  const MB = KB * 1024;
  const GB = MB * 1024;
  if (sizeBytes >= GB) return `${(sizeBytes / GB).toFixed(1)} GB`;
  if (sizeBytes >= MB) return `${(sizeBytes / MB).toFixed(1)} MB`;
  if (sizeBytes >= KB) return `${Math.round(sizeBytes / KB)} KB`;
  return `${sizeBytes} B`;
}
