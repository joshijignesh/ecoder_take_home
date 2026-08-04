import { isTerminalStage, type RunEvent } from "@/types";
import { getRun, getRunRecord, STAGE_MESSAGE } from "@/server/run-engine";
import { error, withAuth } from "@/server/http";

export const dynamic = "force-dynamic";

const TICK_MS = 500;

// Auth: this stream authenticates exactly like every other route — a bearer Authorization header,
// checked via the same withAuth()/requireUser() guard — sent over `@microsoft/fetch-event-source`
// on the client since native EventSource can't set headers. See README for the full rationale.
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return withAuth(req, () => {
    const record = getRunRecord(id);
    if (!record) return error(404, "Run not found");

    const encoder = new TextEncoder();
    let timer: ReturnType<typeof setInterval> | undefined;

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        let closed = false;
        const close = () => {
          if (closed) return;
          closed = true;
          clearInterval(timer);
          try {
            controller.close();
          } catch {
            // already closed by the client disconnecting — nothing left to do.
          }
        };

        const tick = () => {
          const run = getRun(id);
          if (!run) {
            close();
            return;
          }

          const event: RunEvent = {
            stage: run.stage,
            progressPct: run.progressPct,
            message: STAGE_MESSAGE[run.stage],
            ...(run.error ? { error: run.error } : {}),
          };
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));

          if (isTerminalStage(run.stage)) close();
        };

        tick();
        timer = setInterval(tick, TICK_MS);
        req.signal.addEventListener("abort", close);
      },
      cancel() {
        clearInterval(timer);
      },
    });

    return new Response(stream, {
      headers: {
        "content-type": "text/event-stream",
        "cache-control": "no-cache, no-transform",
        connection: "keep-alive",
      },
    });
  });
}
