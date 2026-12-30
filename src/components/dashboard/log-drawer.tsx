"use client";

import { ArrowDownIcon, TerminalIcon } from "lucide-react";
import { memo, useLayoutEffect, useRef, useState } from "react";

import type { LogEntry } from "@/components/dashboard/run-state";
import { Button } from "@/components/ui/button";
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "@/components/ui/trace";

// Everything here is agent or command output: it is rendered as text nodes only.
const Row = memo(function Row({ entry }: { entry: LogEntry }) {
  // shadcn.io "Terminal" pattern: one Trace line per command, its output in a Code Block under it.
  if (entry.kind === "command") {
    return (
      <li className="px-3 py-0.5">
        <Trace>
          <TraceCollapsible defaultOpen>
            <TraceCollapsibleTrigger>
              <TraceLine>
                <TraceIcon>
                  <TerminalIcon aria-hidden />
                </TraceIcon>
                <TraceTitle>{entry.label}</TraceTitle>
              </TraceLine>
            </TraceCollapsibleTrigger>
            <TraceCollapsibleContent>
              <pre className="max-h-64 overflow-auto rounded-md border bg-muted/40 p-2 break-words whitespace-pre-wrap">
                {entry.text}
              </pre>
            </TraceCollapsibleContent>
          </TraceCollapsible>
        </Trace>
      </li>
    );
  }
  return (
    <li className={`flex gap-2 px-3 py-0.5 ${entry.failed ? "text-destructive" : ""}`}>
      <span className="w-16 shrink-0 text-muted-foreground">{entry.stage ?? ""}</span>
      <span className="min-w-0 flex-1 break-words whitespace-pre-wrap">
        <span className="font-semibold">{entry.label}</span> {entry.text}
      </span>
    </li>
  );
});

export function LogDrawer({ logs, connected }: { logs: LogEntry[]; connected: boolean | null }) {
  const scroller = useRef<HTMLDivElement>(null);
  const [following, setFollowing] = useState(true);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && following) el.scrollTop = el.scrollHeight;
  }, [logs, following]);

  return (
    <section aria-label="Agent logs" className="relative flex h-full flex-col">
      <header className="flex items-center gap-2 border-b px-3 py-1 text-xs">
        <h2 className="font-semibold">Agent logs</h2>
        {connected === null ? null : (
          <span className="text-muted-foreground" role="status">
            {connected ? "live" : "connecting…"}
          </span>
        )}
      </header>
      <div
        aria-label="Log output"
        aria-live="off"
        className="min-h-0 flex-1 overflow-auto py-1 font-mono text-xs"
        onScroll={(event) => {
          const el = event.currentTarget;
          setFollowing(el.scrollHeight - el.scrollTop - el.clientHeight < 24);
        }}
        ref={scroller}
        role="log"
        tabIndex={0}
      >
        {logs.length ? (
          <ol>
            {logs.map((entry) => (
              <Row entry={entry} key={entry.id} />
            ))}
          </ol>
        ) : (
          <p className="px-3 text-muted-foreground">Tool calls, file edits and command output show up here.</p>
        )}
      </div>
      {following ? null : (
        <Button className="absolute end-4 bottom-2" onClick={() => setFollowing(true)} size="xs" variant="secondary">
          <ArrowDownIcon aria-hidden /> Latest
        </Button>
      )}
    </section>
  );
}
