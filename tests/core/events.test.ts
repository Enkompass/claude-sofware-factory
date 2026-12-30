import { appendFileSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEventLog } from "@/lib/events/log";
import { createStore } from "@/lib/workspace/store";
import type { FactoryEvent } from "@/lib/types";
import { init, tempRoot } from "./helpers";

let t: ReturnType<typeof tempRoot>;
beforeEach(() => void (t = tempRoot()));
afterEach(() => t.cleanup());

const text = (s: string) => ({ type: "agent.text" as const, payload: { text: s } });

async function setup() {
  const store = createStore(t.root);
  const { slug } = await store.create(init);
  return { store, slug, log: createEventLog(store) };
}

describe("event log", () => {
  it("assigns seq and persists jsonl", async () => {
    const { store, slug, log } = await setup();
    expect(log.emit(slug, "r", text("a")).seq).toBe(1);
    expect(log.emit(slug, "r", { ...text("b"), stage: "pm" })).toMatchObject({ seq: 2, runId: "r", stage: "pm" });
    const lines = readFileSync(path.join(store.dataDir(slug), "events.jsonl"), "utf8").trim().split("\n");
    expect(lines.map((l) => JSON.parse(l).seq)).toEqual([1, 2]);
  });

  it("replays after a seq then goes live, without gaps or duplicates", async () => {
    const { slug, log } = await setup();
    for (let i = 0; i < 3; i++) log.emit(slug, "r", text(String(i)));
    const seen: number[] = [];
    const off = log.subscribe(slug, 1, (e) => {
      seen.push(e.seq);
      // emitting from inside a replay must not reorder or duplicate
      if (e.seq === 2) log.emit(slug, "r", text("nested"));
    });
    log.emit(slug, "r", text("live"));
    expect(seen).toEqual([2, 3, 4, 5]);
    off();
    log.emit(slug, "r", text("after"));
    expect(seen).toHaveLength(4);
  });

  it("keeps order for other subscribers when a listener emits, and survives throwing listeners", async () => {
    const { slug, log } = await setup();
    log.subscribe(slug, 0, (e) => {
      if (e.seq === 1) log.emit(slug, "r", text("nested"));
    });
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    log.subscribe(slug, 0, () => {
      throw new Error("boom");
    });
    const seen: number[] = [];
    log.subscribe(slug, 0, (e) => seen.push(e.seq));
    log.emit(slug, "r", text("a"));
    expect(seen).toEqual([1, 2]);
    spy.mockRestore();
  });

  it("continues seq after a restart, tolerating a torn last line", async () => {
    const { store, slug, log } = await setup();
    log.emit(slug, "r", text("a"));
    log.emit(slug, "r", text("b"));
    appendFileSync(path.join(store.dataDir(slug), "events.jsonl"), '{"seq":3,"ru');
    delete (globalThis as Record<string, unknown>).__factoryEventChannels;
    vi.resetModules();
    const fresh = (await import("@/lib/events/log")).createEventLog(store);
    expect(fresh.emit(slug, "r2", text("c")).seq).toBe(3);
    const seen: FactoryEvent[] = [];
    fresh.subscribe(slug, 0, (e) => seen.push(e))();
    expect(seen.map((e) => e.seq)).toEqual([1, 2, 3]);
  });
});
