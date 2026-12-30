"use client";

import { useEffect, useState } from "react";

import type { RunState, StageStatus } from "@/components/dashboard/run-state";
import {
  Steps,
  StepsIndicator,
  StepsItem,
  StepsList,
  StepsSeparator,
  StepsTitle,
} from "@/components/ui/steps";
import { STAGES, type Stage } from "@/lib/types";

const LABELS: Record<Stage, string> = { pm: "PM", architect: "Architect", builder: "Builder", qa: "QA" };
const STATUS_TEXT: Record<StageStatus, string> = {
  idle: "waiting",
  active: "working",
  succeeded: "done",
  failed: "failed",
};

export function formatDuration(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function Elapsed({ run }: { run: RunState["run"] }) {
  const [now, setNow] = useState(() => Date.now());
  const running = run?.status === "running";
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running]);
  if (!run) return "0:00";
  return formatDuration(run.durationMs ?? now - run.startedTs);
}

export function Pipeline({ state }: { state: RunState }) {
  const { stages, usage, run } = state;
  const current = STAGES.findIndex((s) => stages[s].status === "active" || stages[s].status === "failed");
  // With nothing in progress, the step sits just past the last finished stage.
  const step = current >= 0 ? current : STAGES.findLastIndex((s) => stages[s].status === "succeeded") + 1;

  return (
    <section aria-label="Pipeline" className="flex flex-wrap items-center gap-x-6 gap-y-2 border-b px-3 py-2">
      <Steps className="min-w-72 flex-1" count={STAGES.length} step={step}>
        <StepsList aria-label="Pipeline stages" className="w-full [--steps-size:--spacing(6)]" role="list">
          {STAGES.map((stage, index) => {
            const { status, attempt } = stages[stage];
            // Iterations reuse the documents from the first build.
            const reused = run?.kind === "iterate" && status === "idle" && (stage === "pm" || stage === "architect");
            return (
              <StepsItem index={index} key={stage} role="listitem">
                <span className="flex items-center gap-2">
                  <StepsIndicator
                    className={
                      status === "failed"
                        ? "border-destructive! bg-destructive! text-white!"
                        : status === "active"
                          ? "animate-pulse motion-reduce:animate-none"
                          : ""
                    }
                  >
                    {status === "failed" ? "!" : index + 1}
                  </StepsIndicator>
                  <span className="flex flex-col gap-0.5">
                    <StepsTitle>{LABELS[stage]}</StepsTitle>
                    <span className="text-xs text-muted-foreground">
                      {reused ? "reused" : STATUS_TEXT[status]}
                      {stage === "qa" && attempt ? `, attempt ${attempt}` : ""}
                    </span>
                  </span>
                </span>
                <StepsSeparator />
              </StepsItem>
            );
          })}
        </StepsList>
      </Steps>
      <dl className="flex gap-4 text-xs tabular-nums">
        {(
          [
            ["Tokens in", usage.inputTokens.toLocaleString("en-US")],
            ["Tokens out", usage.outputTokens.toLocaleString("en-US")],
            ["Cache read", usage.cacheReadTokens.toLocaleString("en-US")],
            ["Est. cost", `$${usage.costUsd.toFixed(2)}`],
          ] as const
        ).map(([label, value]) => (
          <div key={label}>
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="font-medium">{value}</dd>
          </div>
        ))}
        <div>
          <dt className="text-muted-foreground">Elapsed</dt>
          <dd className="font-medium">
            <Elapsed key={run?.id} run={run} />
          </dd>
        </div>
      </dl>
    </section>
  );
}
