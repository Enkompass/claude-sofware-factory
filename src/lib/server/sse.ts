import type { EventLog } from "../contracts";
import type { FactoryEvent } from "../types";

export const formatEvent = (e: FactoryEvent) => `id: ${e.seq}\nevent: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`;

export function eventStream(log: EventLog, slug: string, req: Request, heartbeatMs = 15_000): Response {
  const after = Number(req.headers.get("last-event-id"));
  const encoder = new TextEncoder();
  let close = () => {};

  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      // Filled in below; close() can already run while subscribe() is replaying.
      const handles: { unsubscribe?: () => void; heartbeat?: ReturnType<typeof setInterval> } = {};
      close = () => {
        if (closed) return;
        closed = true;
        clearInterval(handles.heartbeat);
        handles.unsubscribe?.();
        req.signal.removeEventListener("abort", close);
        try {
          controller.close();
        } catch {
          // Already cancelled by the reader.
        }
      };
      const send = (chunk: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          close();
        }
      };
      send(": connected\n\n");
      handles.unsubscribe = log.subscribe(slug, Number.isSafeInteger(after) && after > 0 ? after : 0, (e) => send(formatEvent(e)));
      handles.heartbeat = setInterval(() => send(": ping\n\n"), heartbeatMs);
      req.signal.addEventListener("abort", close);
      if (req.signal.aborted) close();
    },
    cancel: () => close(),
  });

  return new Response(body, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      "x-accel-buffering": "no",
    },
  });
}
