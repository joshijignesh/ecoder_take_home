import { describe, expect, it } from "vitest";
import { createJobSchema, sourceUrlSchema } from "@/features/jobs/schemas";

describe("sourceUrlSchema", () => {
  it.each([
    "https://cdn.example.com/videos/movie.mp4",
    "http://example.com/clip.mov",
    "https://cdn.example.com/videos/clip.mkv",
    "https://example.com/stream.m3u8",
  ])("accepts %s", (url) => {
    expect(sourceUrlSchema.safeParse(url).success).toBe(true);
  });

  it.each([
    "",
    "not a url",
    "ftp://example.com/video.mp4",
    "https://example.com",
    "https://example.com/document.pdf",
    // Non-public hosts are rejected upfront (unreachable by a worker + SSRF guard):
    "http://localhost/video.mp4",
    "http://127.0.0.1/video.mp4",
    "http://10.0.0.5/video.mp4",
    "http://192.168.1.10/video.mp4",
    "http://169.254.169.254/latest/meta-data/video.mp4", // cloud metadata endpoint
  ])("rejects %s", (url) => {
    expect(sourceUrlSchema.safeParse(url).success).toBe(false);
  });
});

describe("createJobSchema", () => {
  it("accepts an omitted title", () => {
    expect(createJobSchema.safeParse({ sourceUrl: "https://example.com/a.mp4" }).success).toBe(true);
  });

  it("rejects a title over 80 characters", () => {
    const result = createJobSchema.safeParse({
      sourceUrl: "https://example.com/a.mp4",
      title: "x".repeat(81),
    });
    expect(result.success).toBe(false);
  });
});
