import { z } from "zod";

// A syntactically valid http(s) URL that plausibly points at a media file. Real-world source URLs
// don't always carry a recognizable extension (signed CDN URLs, HLS manifests behind a proxy, …),
// but rejecting the obvious non-media cases (bad scheme, no host, no path) catches the mistakes a
// user is actually likely to make while still accepting real media URLs.
const MEDIA_EXTENSIONS = [".mp4", ".mov", ".mkv", ".webm", ".avi", ".m4v", ".m3u8", ".mpd"];

// A media worker fetches the source from its own network, so localhost / private / link-local hosts
// are never valid sources — and rejecting them upfront also closes an SSRF hole (e.g. a URL aimed at
// the cloud metadata endpoint at 169.254.169.254). This is knowable from the URL alone, so we fail it
// at request time rather than letting a run start and burn ~10s only to fail. Covers the common cases
// — a hardened deployment would still resolve DNS and re-check the resolved IP server-side.
function isNonPublicHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, ""); // strip any IPv6 brackets
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  if (host === "::1" || host === "0.0.0.0") return true;

  const v4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!v4) return false;
  const a = Number(v4[1]);
  const b = Number(v4[2]);
  if (a === 127 || a === 10) return true; // loopback / private
  if (a === 192 && b === 168) return true; // private
  if (a === 172 && b >= 16 && b <= 31) return true; // private
  if (a === 169 && b === 254) return true; // link-local, incl. cloud metadata
  return false;
}

export const sourceUrlSchema = z
  .string()
  .trim()
  .min(1, "Source URL is required")
  .superRefine((value, ctx) => {
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      ctx.addIssue({ code: "custom", message: "Enter a valid URL, e.g. https://example.com/video.mp4" });
      return;
    }

    if (url.protocol !== "http:" && url.protocol !== "https:") {
      ctx.addIssue({ code: "custom", message: "URL must use http:// or https://" });
      return;
    }

    if (isNonPublicHost(url.hostname)) {
      ctx.addIssue({
        code: "custom",
        message: "Source must be a publicly reachable host, not localhost or a private address",
      });
      return;
    }

    const hasPath = url.pathname.length > 1;
    const looksLikeMedia = MEDIA_EXTENSIONS.some((ext) => url.pathname.toLowerCase().endsWith(ext));
    if (!hasPath || !looksLikeMedia) {
      ctx.addIssue({
        code: "custom",
        message: "URL should point to a media file (e.g. .mp4, .mov, .webm, .m3u8)",
      });
    }
  });

export const createJobSchema = z.object({
  sourceUrl: sourceUrlSchema,
  title: z
    .string()
    .trim()
    .max(80, "Keep the title under 80 characters")
    .optional()
    .or(z.literal("")),
});
export type CreateJobInput = z.infer<typeof createJobSchema>;
