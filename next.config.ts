import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Keep native-binary / dynamic-require packages out of the server bundle:
  //  - ffmpeg-static / ffprobe-static resolve their binary path relative to their own module
  //    location; if inlined, that path breaks (points at a non-existent `/ROOT/...`) and spawn fails
  //    with ENOENT.
  //  - @huggingface/transformers loads onnxruntime-node (a native addon) and resolves model files at
  //    runtime, which bundling breaks the same way.
  serverExternalPackages: [
    "ffmpeg-static",
    "ffprobe-static",
    "@huggingface/transformers",
    "onnxruntime-node",
  ],
};

export default nextConfig;
