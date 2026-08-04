// ffprobe-static ships no type declarations. It default-exports the resolved binary path.
declare module "ffprobe-static" {
  const ffprobe: { path: string };
  export default ffprobe;
}
