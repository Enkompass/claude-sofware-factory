import { appendFileSync, existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { EventLog, Store } from "@/lib/contracts";
import type { FactoryEvent } from "@/lib/types";

interface Subscriber {
  afterSeq: number;
  listener: (e: FactoryEvent) => void;
  queue: FactoryEvent[];
  draining: boolean;
  closed: boolean;
}

interface Channel {
  seq: number;
  /** A crash can leave a partial last line; it must be closed off before appending. */
  torn: boolean;
  subscribers: Set<Subscriber>;
}

/** Process-global so seq and live delivery are shared by all log instances and Next module reloads. */
const channels: Map<string, Channel> = ((globalThis as { __factoryEventChannels?: Map<string, Channel> })
  .__factoryEventChannels ??= new Map());

function load(file: string): { events: FactoryEvent[]; torn: boolean } {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return { events: [], torn: false };
    throw e;
  }
  const events: FactoryEvent[] = [];
  for (const line of text.split("\n")) {
    if (!line) continue;
    try {
      events.push(JSON.parse(line) as FactoryEvent);
    } catch {
      // partial line from a crash
    }
  }
  return { events, torn: text !== "" && !text.endsWith("\n") };
}

/** In-order delivery even when a listener emits: nested events wait their turn in the queue. */
function drain(sub: Subscriber) {
  sub.draining = true;
  for (let i = 0; i < sub.queue.length && !sub.closed; i++) {
    const event = sub.queue[i];
    if (event.seq <= sub.afterSeq) continue;
    try {
      sub.listener(event);
    } catch (e) {
      console.error("Event listener failed:", e);
    }
  }
  sub.queue.length = 0;
  sub.draining = false;
}

export function createEventLog(store: Store): EventLog {
  const fileFor = (slug: string) => path.join(store.dataDir(slug), "events.jsonl");

  function channel(file: string): Channel {
    let ch = channels.get(file);
    if (!ch) {
      const { events, torn } = load(file);
      ch = { seq: events.at(-1)?.seq ?? 0, torn, subscribers: new Set() };
      channels.set(file, ch);
    } else if (!existsSync(file)) {
      // project deleted and its slug reused
      ch.seq = 0;
      ch.torn = false;
    }
    return ch;
  }

  return {
    emit(slug, runId, event) {
      const file = fileFor(slug);
      const ch = channel(file);
      const full = { ...event, seq: ch.seq + 1, runId, ts: Date.now() } as FactoryEvent;
      appendFileSync(file, `${ch.torn ? "\n" : ""}${JSON.stringify(full)}\n`);
      ch.seq = full.seq;
      ch.torn = false;
      // queue for everyone before delivering to anyone, so a nested emit cannot overtake this event
      const subs = [...ch.subscribers];
      for (const sub of subs) sub.queue.push(full);
      for (const sub of subs) if (!sub.draining) drain(sub);
      return full;
    },

    subscribe(slug, afterSeq, listener) {
      const file = fileFor(slug);
      const ch = channel(file);
      // reading and registering happen in one synchronous step: nothing can be emitted in between
      const sub: Subscriber = { afterSeq, listener, queue: load(file).events, draining: false, closed: false };
      ch.subscribers.add(sub);
      drain(sub);
      return () => {
        sub.closed = true;
        ch.subscribers.delete(sub);
      };
    },
  };
}
