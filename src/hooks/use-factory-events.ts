"use client";

import { useEffect, useMemo, useReducer, useState } from "react";

import { api } from "@/components/dashboard/api";
import { initialRunState, runReducer } from "@/components/dashboard/run-state";
import type { EventType, FactoryEvent } from "@/lib/types";

// A record so that adding an event type to the contract fails the type check here.
const EVENT_TYPES = Object.keys({
  "run.started": 0,
  "run.finished": 0,
  "stage.started": 0,
  "stage.finished": 0,
  "agent.text": 0,
  "agent.tool_use": 0,
  "agent.tool_result": 0,
  "command.output": 0,
  usage: 0,
  "server.status": 0,
  "file.changed": 0,
  error: 0,
} satisfies Record<EventType, 0>) as EventType[];

const FLUSH_MS = 60;
const RETRY_MS = 3_000;

/** One EventSource for the selected project, reduced into view state. */
export function useFactoryEvents(slug: string | null, onConnectionError: () => void) {
  const [state, dispatch] = useReducer(runReducer, null, initialRunState);
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    if (!slug) return;
    let source: EventSource;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let flush: ReturnType<typeof setTimeout> | undefined;
    let buffer: FactoryEvent[] = [];

    // A replay can be thousands of messages: render them in batches.
    const push = (event: FactoryEvent) => {
      buffer.push(event);
      flush ??= setTimeout(() => {
        flush = undefined;
        dispatch({ type: "events", slug, events: buffer });
        buffer = [];
      }, FLUSH_MS);
    };

    const connect = () => {
      source = new EventSource(api.eventsUrl(slug));
      source.onopen = () => setConnected(true);
      for (const type of EVENT_TYPES) {
        source.addEventListener(type, (message) => {
          // "error" is also EventSource's own connection event, which has no data.
          if (!(message instanceof MessageEvent)) return;
          try {
            push({ ...JSON.parse(message.data as string), type } as FactoryEvent);
          } catch {
            // Ignore a malformed frame; the stream carries on.
          }
        });
      }
      source.addEventListener("error", (event) => {
        if (event instanceof MessageEvent) return;
        setConnected(false);
        // The browser retries dropped connections itself, but not HTTP errors.
        if (source.readyState === EventSource.CLOSED) {
          onConnectionError();
          clearTimeout(retry);
          retry = setTimeout(connect, RETRY_MS);
        }
      });
    };
    connect();

    return () => {
      source.close();
      clearTimeout(retry);
      clearTimeout(flush);
      setConnected(false);
      dispatch({ type: "reset" });
    };
  }, [slug, onConnectionError]);

  const empty = useMemo(() => initialRunState(slug), [slug]);
  return { state: state.slug === slug ? state : empty, connected };
}
