// Centralized backend route paths, so a path never has to be typed twice.
export const endpoints = {
  login: "/api/auth/login",
  refresh: "/api/auth/refresh",
  jobs: "/api/jobs",
  job: (id: string) => `/api/jobs/${id}`,
  runs: "/api/runs",
  run: (id: string) => `/api/runs/${id}`,
  runEvents: (id: string) => `/api/runs/${id}/events`,
  runAudio: (id: string) => `/api/runs/${id}/audio`,
  runTranscript: (id: string) => `/api/runs/${id}/transcript`,
  runDownloadTicket: (id: string, label: string) =>
    `/api/runs/${id}/download/${encodeURIComponent(label)}/ticket`,
} as const;
