# Encodr — Media Transcoding Dashboard

A small dashboard where a signed-in user creates an encode **job** from a media URL, starts a
**run**, and watches its **progress stream live** over SSE. The run is a *real* ffmpeg pipeline: it
downloads the source, probes it, and transcodes H.264/AAC MP4 renditions (1080p/720p/480p,
downscale-only). Then, from the results screen, they can generate two more outputs **on demand**:

- **Audio** — extract an MP3 (ffmpeg), generated when you click, not upfront.
- **Transcript** — speech-to-text via a local Whisper model (`@huggingface/transformers`), no API key
  or cloud service — also generated on demand.

Putting audio/transcript after the encode (rather than choosing upfront) means the slow transcription
only ever runs when actually asked for. Built against the brief in `BRIEF.md`.

## Run it

```bash
npm install
npm run dev        # http://localhost:3000
npm run test:run   # vitest — incl. a real end-to-end transcode
npm run typecheck  # tsc --noEmit, strict, no `any`
npm run build      # production build
```

Requires **Node 20.19+** (the pinned toolchain — Vite 8/rolldown/jsdom — ships native binaries that
require that patch or newer; plain "Node 20" below 20.19 will fail dependency install with a
`Cannot find native binding` error unrelated to this app's code). The `ffmpeg`/`ffprobe` binaries
are bundled via `ffmpeg-static` / `ffprobe-static`, so no system install is needed. The Whisper
model for transcripts (~40MB) is downloaded from the Hugging Face hub on the first transcript run and
cached under `.models/` — so that one run needs network and takes longer; everything else is offline.

**Demo login:** `demo@encodr.dev` / `password123`. There's no sign-up — this is the one hard-coded
user, per the brief.

**Try it with a real video.** Paste any direct http(s) link to a media file and start the run — it
downloads, probes, and transcodes MP4 renditions (only *downscaling* — a 720p source never gets a
fabricated 1080p). On the results screen, **Extract MP3** and **Audio → Text** generate those outputs
on demand. A clip with real speech and an audio track shows the transcript best:

```
https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4   # video + audio (birdsong)
https://test-videos.co.uk/vids/bigbuckbunny/mp4/h264/360/Big_Buck_Bunny_360_10s_1MB.mp4  # video only
```

The MP3 / transcript buttons are disabled with a note when the source has no audio track.

**Failures are real, and each surfaces at the earliest stage it's detectable** — the pipeline never
runs to the end just to fail:

| Fault | Fails at | Why there |
| --- | --- | --- |
| Bad scheme / non-media path / localhost / private / metadata host | *rejected upfront* (`422`, no run) | Knowable from the URL alone. `sourceUrlSchema` blocks it — this also closes an SSRF hole now that the server actually fetches the URL. |
| Unreachable URL, 404, oversized file | `DOWNLOADING` | The fetch itself fails. |
| Not a real media container, no video stream, unreadable duration | `PROBING` | `ffprobe` rejects it before any decode. |
| Corrupt mid-stream frame | `TRANSCODING` | Only visible once the decoder reaches it. |

## Project structure

The scaffold's flat `app/ lib/ components/` layout was reorganized into a feature-based `src/` tree
so the codebase scales past this exercise's size:

```
src/
  app/            routing + layouts only (App Router pages, Route Handlers)
    api/          thin Route Handlers — parse/validate the request, call into src/server, respond.
                  No business logic lives here (App Router requires handlers under app/, nothing else)
  server/         the backend implementation the handlers call into (auth, tokens, in-memory stores,
                  the ffmpeg run engine, the Whisper transcriber) — plain modules, outside the router
  components/     global, domain-agnostic UI (Button, TextField, StatusBadge, ProgressBar, AppHeader)
  features/       domain logic, one folder per feature (auth, jobs, runs) — hooks, schemas,
                  feature-specific components
  services/       the backend-for-frontend HTTP client (fetch wrapper, endpoint paths)
  lib/            third-party/infra config (QueryClient factory, the token-store)
  types/          the shared Job/EncodeRun/Stage contract, used by both server and client
  utils/          generic helpers (cn(), duration/size formatting)
```

Route Handlers must physically live under `app/api/**` (that's how the App Router maps URLs), but the
logic they call doesn't — keeping it in a top-level `src/server/` keeps the handlers thin and the
implementation testable in isolation.

Pages under `src/app/**` are composition-only — they wire feature hooks/components together and
hold no business logic themselves; that lives in `features/*/hooks`.

## UI

- **Fonts** — Inter (UI) and JetBrains Mono (log / numeric columns), self-hosted via `next/font`.
- **Icons** — [`lucide-react`](https://lucide.dev) throughout (no emoji).
- **Theming** — semantic design tokens (`surface`, `border`, `muted`, `accent`, `success`, `danger`…)
  defined once per theme in `globals.css` and exposed to Tailwind v4 via `@theme`, so components read
  `bg-surface` / `text-muted` / `border-border` rather than hard-coded colors. Light and dark are both
  supported and driven by `prefers-color-scheme`.
- The run detail screen uses explicit variant components (`RunProgress` / `RunLog` / `RunFailed` /
  `RunResults`) selected by the run's status, rather than one component branching on booleans.

## Key design decisions

**Auth tokens.** Hand-rolled HMAC-SHA256 signed tokens (`src/server/tokens.ts`) rather than
pulling in `jsonwebtoken`/`jose` — one hard-coded user doesn't justify the extra dependency, and the
format (`base64url(payload).signature`, `type: "access"|"refresh"` embedded so one can't be replayed
as the other) is easy to read and explain. Access tokens live **60s**; refresh tokens **30 min**.

**Authenticating the SSE stream.** `GET /api/runs/:id/events` authenticates exactly like every other
route — a bearer `Authorization` header — sent via `@microsoft/fetch-event-source` on the client,
since native `EventSource` can't set headers. I considered a short-lived query-param token (leaks
into server/proxy logs, and is a second token type to mint and reason about) and a cookie (a second,
parallel auth mechanism alongside the bearer tokens used everywhere else). Reusing the bearer header
keeps one auth story end-to-end and lets the events route share the same `withAuth`/`requireUser`
guard as every other handler, unchanged.

**Refresh + retry.** `src/services/api.ts`'s `request()` attaches the access token, and on a 401
attempts **one** silent refresh (`POST /api/auth/refresh`) and retries the original request once; if
refresh fails it clears tokens and dispatches a `logout` event the auth provider listens for, which
routes back to `/signin`. Concurrent 401s share a single in-flight refresh via a module-level
`inFlightRefresh` promise, rather than each firing their own `POST /api/auth/refresh` ("refresh
stampede") — the brief calls this scenario out explicitly, so it's treated as core, not stretch.
Login and the refresh call itself go through a separate `publicPost()` helper, not the authenticated
client — a wrong-password 401 on `/api/auth/login` must surface as invalid credentials, not trigger a
refresh attempt (there's no token to refresh yet).

**Run engine.** `src/server/run-engine.ts` runs a real pipeline: `DOWNLOADING → PROBING →
TRANSCODING → PACKAGING → COMPLETED`. `createRun` starts it detached (fire-and-forget) and it mutates
an in-memory record in place, so `getRun` and the SSE stream read live state — actual download bytes
and ffmpeg's own `-progress` output drive the bar, not a clock. The run produces the MP4 renditions
and *keeps the downloaded source on disk*; the MP3 and transcript are then produced **on demand** by
`generateAudio` / `generateTranscript` (idempotent, and de-duplicated so a double-click can't run the
work twice) via `POST /api/runs/:id/audio` and `.../transcript`. `src/server/ffmpeg.ts` wraps the
bundled binaries (`downloadSource`, `probe`, `transcode`, `extractAudio`, and `decodeToPcm16kMono` for
Whisper); `src/server/transcribe.ts` lazily loads a local Whisper model once and reuses it. Every
artifact is written to a scratch dir under the OS temp dir and streamed back through one auth-guarded
`GET /api/runs/:id/download/:key` route. A job's `status` is *derived* from its latest run rather than
stored redundantly, so the two can't drift.

Because it's real, this is CPU-bound and stateful — fine for a single-process `next dev` demo, but a
production system would offload the work to a worker/queue rather than run ffmpeg + a model inside a
route. `selectRenditions()` (the downscale-only ladder) is a pure, directly-tested function;
everything else is covered by real end-to-end runs in the tests.

**Native-binary packages.** `ffmpeg-static`, `ffprobe-static`, and `@huggingface/transformers`
(onnxruntime-node) are listed in `serverExternalPackages` (`next.config.ts`). They resolve binary /
model paths relative to their own on-disk location; if the bundler inlines them those paths break
(they point at a non-existent `/ROOT/...`) and the process fails at runtime. This only surfaces in the
real Next server — the unit tests pass either way — so it's caught by a live end-to-end run, not the
suite.

**Client run state.** `useRunStream` models the SSE subscription as a discriminated union via
`useReducer` (`idle | connecting | running | completed | failed`), so a "failed" state can never
carry a stale progress bar and a "completed" state never carries an error — the impossible-states
problem the brief calls out. The stream is opened/aborted inside a `useEffect` keyed on `runId`, with
`AbortController.abort()` in the cleanup function, so navigating away or unmounting always tears the
connection down; there's no `EventSource`/timer left running in the background.

**React/Next.js performance & composition.** Ternaries over `&&` for conditional UI, booleans like
`isLive` derived during render rather than in effects, one `useReducer` instead of parallel
`useState`s for stream state, direct imports (no barrel `index.ts` files), and explicit variant
components (`RunProgress`/`RunFailed`/`RunResults`) instead of one component branching on several
booleans — following the Vercel React/Next.js guidelines vendored in `.agents/skills/`.

## Assumptions made

- `progressPct` on both the SSE event and `EncodeRun` is **overall** 0–100 across the whole run, not
  per-stage — the brief's example (`"progressPct": 62` during `TRANSCODING`) is consistent with
  either reading, so I picked the simpler one.
- `EncodeResult.durationSec` is the *source media's* real duration as reported by `ffprobe`, distinct
  from the run's own wall-clock time (which scales with the file — a longer source takes longer).
- A syntactically valid http(s) URL isn't sufficient for "a media URL" — the validator also requires
  a path ending in a recognizable media extension (`.mp4`, `.mov`, `.m3u8`, …) and a publicly
  reachable host (localhost / private / link-local addresses are rejected). That host check matters
  more than the usual input-hygiene: the server now genuinely fetches the URL, so it closes an SSRF
  hole against the cloud metadata endpoint. The extension check is deliberately loose — a hardened
  build would relax it and rely on `ffprobe` (some legitimate CDN/HLS URLs carry no extension).
- Job detail resumes watching an in-progress run's SSE stream on mount (e.g. after a refresh) rather
  than only when the user clicks "Start encode" in the current session — otherwise navigating away
  mid-run and back would strand the UI with no way to see live progress again.

## Testing strategy

A few meaningful tests over many trivial ones, per the brief:

- **`run-engine.test.ts`** — the downscale-only rendition ladder (pure `selectRenditions`), plus real
  end-to-end runs: it synthesizes clips with the bundled ffmpeg, serves them over loopback, and drives
  the actual pipeline — transcoding renditions, then extracting an MP3 on demand (asserting it's
  idempotent), gating audio/transcript on a silent source, and transcribing a real speech clip (JFK)
  with local Whisper to assert the text. It also asserts the fail-fast paths — a 404 fails in
  `DOWNLOADING`, a non-media body in `PROBING`. No mocking; the transcript case fetches a sample +
  model, so it skips (rather than fails) when offline.
- **`tokens.test.ts`** — issue/verify round-trip, expiry, and that an access token can't be verified
  as a refresh token or vice versa (tests the auth boundary, not just the happy path).
- **`schemas.test.ts`** — the source-URL validator's accept/reject cases, including that non-public
  hosts (localhost, private ranges, the cloud metadata IP) are rejected upfront.
- **`api-client.test.ts`** — the 401 → silent refresh → retry-once flow, that concurrent 401s share
  one refresh call, and that a failed refresh clears tokens and stops retrying. This is the trickiest
  async behavior in the app and the easiest to silently regress.
- **`create-job-form.test.tsx`** — client-side validation blocks submission, a server-side 422 maps
  onto the right field, and the form resets on success.

## What I'd do next with more time

- **SSE reconnect/resume** after a transient disconnect (the underlying library already retries with
  backoff by default; resuming from the exact last-seen progress rather than just reopening the
  connection would need the server to accept a "since" cursor).
- **Optimistic UI** on job creation, with rollback on failure.
- **A Playwright e2e** covering the happy path end-to-end in a real browser.
- Polling fallback for `useJob` while a run is active, as a defense-in-depth alongside the SSE-driven
  `invalidateQueries` calls, in case a terminal event is ever missed.
