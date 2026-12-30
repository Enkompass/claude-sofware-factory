import { describe, expect, it } from "vitest";

import { initialRunState, LOG_LIMIT, runReducer, type RunState } from "@/components/dashboard/run-state";
import type { FactoryEvent, NewEvent } from "@/lib/types";

const events = (list: NewEvent[], from = 1): FactoryEvent[] =>
  list.map((e, i) => ({ ...e, seq: from + i, runId: "r1", ts: 1000 + i }) as FactoryEvent);

const feed = (list: FactoryEvent[], state: RunState = initialRunState("a"), slug = "a") =>
  runReducer(state, { type: "events", slug, events: list });

const usage = { inputTokens: 10, outputTokens: 5, cacheReadTokens: 2, costUsd: 0.1 };
const started: NewEvent = { type: "run.started", payload: { kind: "build", prompt: "todo app" } };

describe("runReducer", () => {
  it("tracks stages, attempts, usage and the finished run", () => {
    const state = feed(
      events([
        started,
        { type: "stage.started", stage: "pm", payload: {} },
        { type: "usage", payload: usage },
        { type: "stage.finished", stage: "pm", payload: { status: "succeeded", durationMs: 5 } },
        { type: "stage.started", stage: "qa", payload: { attempt: 2 } },
      ]),
    );
    expect(state.stages.pm.status).toBe("succeeded");
    expect(state.stages.qa).toEqual({ status: "active", attempt: 2 });
    expect(state.usage).toEqual(usage);
    expect(state.built).toBe(false);

    const done = feed(
      events([{ type: "run.finished", payload: { status: "succeeded", usage, durationMs: 9 } }], 6),
      state,
    );
    expect(done.run).toMatchObject({ status: "succeeded", durationMs: 9 });
    expect(done.stages.qa.status).toBe("succeeded");
    expect(done.built).toBe(true);
    expect(done.chat).toMatchObject([{ prompt: "todo app", status: "succeeded" }]);
  });

  it("takes each usage event as the run total", () => {
    const later = { ...usage, inputTokens: 30, costUsd: 0.3 };
    const state = feed(events([started, { type: "usage", payload: usage }, { type: "usage", payload: later }]));
    expect(state.usage).toEqual(later);
  });

  it("ignores replayed events by seq", () => {
    const list = events([started, { type: "agent.text", payload: { text: "hi" } }]);
    const once = feed(list);
    expect(feed(list, once)).toEqual(once);
    expect(once.chat[0]?.reply).toBe("hi");
  });

  it("resets when the project changes", () => {
    const a = feed(events([started]));
    const b = feed(events([{ type: "file.changed", payload: { path: "x" } }]), a, "b");
    expect(b.slug).toBe("b");
    expect(b.chat).toEqual([]);
    expect(b.filesVersion).toBe(1);
    expect(runReducer(a, { type: "reset" })).toEqual(initialRunState(null));
  });

  it("starts each run with fresh stages and usage", () => {
    const state = feed(
      events([
        started,
        { type: "usage", payload: usage },
        { type: "stage.started", stage: "pm", payload: {} },
        { type: "run.finished", payload: { status: "stopped", usage, durationMs: 1 } },
        { type: "run.started", payload: { kind: "iterate", prompt: "add search" } },
      ]),
    );
    expect(state.stages.pm.status).toBe("idle");
    expect(state.usage.costUsd).toBe(0);
    expect(state.chat).toHaveLength(2);
  });

  it("joins output chunks, strips ANSI codes and caps the log", () => {
    const chunk = (text: string): NewEvent => ({
      type: "command.output",
      payload: { command: "npm run build", stream: "stdout", chunk: text },
    });
    const joined = feed(events([chunk("\u001b[32mok"), chunk(" done\u001b[0m")]));
    expect(joined.logs).toHaveLength(1);
    expect(joined.logs[0]?.text).toBe("ok done");

    const many = Array.from(
      { length: LOG_LIMIT + 10 },
      (_, i): NewEvent => ({ type: "file.changed", payload: { path: `f${i}` } }),
    );
    const capped = feed(events(many));
    expect(capped.logs).toHaveLength(LOG_LIMIT);
    expect(capped.logs.at(-1)?.text).toBe(`f${LOG_LIMIT + 9}`);
  });
});
