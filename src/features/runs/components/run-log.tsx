"use client";

import { useEffect, useRef } from "react";
import { Check, Loader2, Terminal, X } from "lucide-react";

interface RunLogProps {
  messages: string[];
  /** The run is still live — the newest line is the in-progress stage and gets a spinner. */
  busy?: boolean;
  /** The run ended in failure — mark the final line with an error glyph instead of a check. */
  failed?: boolean;
}

export function RunLog({ messages, busy = false, failed = false }: RunLogProps) {
  const scrollRef = useRef<HTMLDivElement>(null);

  // Keep the newest line in view as the stream appends.
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages]);

  return (
    <div className="overflow-hidden rounded-xl border border-border bg-surface shadow-sm">
      <div className="flex items-center gap-2 border-b border-border bg-surface-muted px-4 py-2.5">
        <Terminal className="size-3.5 text-muted" aria-hidden />
        <span className="text-xs font-medium text-muted-strong">Run log</span>
      </div>
      <div
        ref={scrollRef}
        className="max-h-56 overflow-y-auto bg-[#0b0b0f] p-4 font-mono text-xs leading-relaxed text-neutral-300"
      >
        <ul className="space-y-1.5">
          {messages.map((message, index) => {
            // Log lines are append-only and never reordered — index is a stable key here.
            const isLast = index === messages.length - 1;
            const active = isLast && busy;
            const errored = isLast && failed;
            return (
              <li key={index} className="flex items-center gap-2">
                <span className="grid size-3.5 shrink-0 place-items-center" aria-hidden>
                  {active ? (
                    <Loader2 className="size-3.5 animate-spin text-neutral-400" />
                  ) : errored ? (
                    <X className="size-3.5 text-red-400" />
                  ) : (
                    <Check className="size-3.5 text-emerald-500" />
                  )}
                </span>
                <span className={active ? "text-neutral-100" : "text-neutral-400"}>{message}</span>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
