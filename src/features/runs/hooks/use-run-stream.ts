"use client";

import { useEffect, useReducer, useRef } from "react";
import { fetchEventSource, type EventSourceMessage } from "@microsoft/fetch-event-source";
import type { RunEvent, Stage } from "@/types";
import { getAccessToken } from "@/lib/token-store";
import { refreshAccessToken } from "@/services/api";
import { endpoints } from "@/services/endpoints";

export type RunStreamStatus = "idle" | "connecting" | "running" | "completed" | "failed";

// A discriminated-by-status shape rather than independent booleans — a "failed" state can never
// carry a stale progress bar, a "completed" state never carries an error, etc.
export interface RunStreamState {
  /**
   * The run this state describes. State lags a change of `runId` by one render (the reset happens in
   * an effect), so consumers deciding "is this run finished?" must check that the state they're
   * reading actually belongs to the run they're asking about.
   */
  runId: string | null;
  status: RunStreamStatus;
  stage: Stage | null;
  progressPct: number;
  log: string[];
  error: string | null;
}

const initialState: RunStreamState = {
  runId: null,
  status: "idle",
  stage: null,
  progressPct: 0,
  log: [],
  error: null,
};

type Action =
  | { type: "connecting"; runId: string }
  | { type: "event"; event: RunEvent }
  | { type: "error"; message: string };

function reducer(state: RunStreamState, action: Action): RunStreamState {
  switch (action.type) {
    case "connecting":
      return { ...initialState, runId: action.runId, status: "connecting" };
    case "event": {
      const { stage, progressPct, message, error } = action.event;
      const status: RunStreamStatus =
        stage === "COMPLETED" ? "completed" : stage === "FAILED" ? "failed" : "running";
      // The SSE stream ticks on a fixed interval and re-sends the current stage's message every
      // tick, so consecutive events within a stage repeat the same line. Collapse them: append only
      // when the message actually changes, yielding one log line per stage transition. The live
      // progress bar still advances via progressPct between ticks.
      const isNewLine = message !== state.log[state.log.length - 1];
      const nextError = error ?? null;
      // Bail out with the *same* state object when the tick carried nothing new. Returning a fresh
      // object every 500ms re-renders the whole detail page twice a second for the entire encode,
      // even while a long stage sits on the same stage and percentage.
      if (
        !isNewLine &&
        state.status === status &&
        state.stage === stage &&
        state.progressPct === progressPct &&
        state.error === nextError
      ) {
        return state;
      }
      return {
        runId: state.runId,
        status,
        stage,
        progressPct,
        error: nextError,
        log: isNewLine ? [...state.log, message] : state.log,
      };
    }
    case "error":
      return { ...state, status: "failed", error: action.message };
  }
}

/** Thrown from onopen/onerror to break fetch-event-source's own retry loop for non-recoverable cases. */
class FatalStreamError extends Error {}

/**
 * Subscribes to /api/runs/:id/events (SSE) and tracks live progress.
 *
 * Auth matches every other request — a bearer Authorization header — sent via
 * `@microsoft/fetch-event-source` since native EventSource can't set headers. A 401 (the access
 * token expired mid-run) triggers the same shared silent-refresh used by services/api.ts, then a
 * single reconnect attempt.
 */
export function useRunStream(runId: string | null, onTerminal?: () => void): RunStreamState {
  const [state, dispatch] = useReducer(reducer, initialState);
  const onTerminalRef = useRef(onTerminal);
  onTerminalRef.current = onTerminal;

  useEffect(() => {
    if (!runId) return;

    const controller = new AbortController();
    dispatch({ type: "connecting", runId });

    async function connect(hasRetried: boolean) {
      try {
        await fetchEventSource(endpoints.runEvents(runId as string), {
          signal: controller.signal,
          openWhenHidden: true,
          headers: { authorization: `Bearer ${getAccessToken() ?? ""}` },
          async onopen(res) {
            if (res.ok) return;
            if (res.status === 401 && !hasRetried) throw new FatalStreamError("unauthorized");
            throw new FatalStreamError(`Failed to open stream: ${res.status}`);
          },
          onmessage(msg: EventSourceMessage) {
            if (!msg.data) return;
            const event = JSON.parse(msg.data) as RunEvent;
            dispatch({ type: "event", event });
            if (event.stage === "COMPLETED" || event.stage === "FAILED") {
              controller.abort();
              onTerminalRef.current?.();
            }
          },
          onerror(err) {
            // Rethrowing stops fetch-event-source's retry loop; anything else falls through to its
            // default exponential-backoff retry, which is what we want for transient network blips.
            if (err instanceof FatalStreamError) throw err;
          },
        });
      } catch (err) {
        if (err instanceof FatalStreamError && !hasRetried) {
          try {
            await refreshAccessToken();
            await connect(true);
            return;
          } catch {
            dispatch({ type: "error", message: "Session expired. Please sign in again." });
            return;
          }
        }
        if (!controller.signal.aborted) {
          dispatch({ type: "error", message: "Lost connection to the run." });
        }
      }
    }

    connect(false);

    return () => controller.abort();
  }, [runId]);

  return state;
}
