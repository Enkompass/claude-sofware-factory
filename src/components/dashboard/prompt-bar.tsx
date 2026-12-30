"use client";

import { HammerIcon, SquareIcon } from "lucide-react";
import { useId, type RefObject } from "react";

import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import type { BuilderModel, CreateProjectBody, StackOptions } from "@/lib/types";

const PRESETS: { name: string; prompt: string; stack: StackOptions }[] = [
  {
    name: "SaaS Dashboard",
    prompt:
      "A SaaS analytics dashboard with KPI cards, revenue and signup charts, a customer table with search and filters, and a settings page. Seed realistic sample data.",
    stack: { dataStore: "sqlite", charts: true, darkMode: true },
  },
  {
    name: "CRUD Tracker",
    prompt:
      "A task tracker where I can create, edit, delete and filter items with a status, priority and due date. Seed a few example items.",
    stack: { dataStore: "sqlite", charts: false, darkMode: true },
  },
  {
    name: "AI Tool",
    prompt:
      "A text assistant tool: paste text, choose an action (summarize, rewrite, extract action items) and see the result with a history of past runs. Mock the model responses locally.",
    stack: { dataStore: "json", charts: false, darkMode: true },
  },
];

const DATA_STORES: Record<StackOptions["dataStore"], string> = { sqlite: "SQLite", json: "JSON file" };
const MODELS: Record<BuilderModel, string> = { sonnet: "Sonnet", opus: "Opus" };

export function PromptBar({
  draft,
  onChange,
  onBuild,
  onStop,
  submitting,
  activeName,
  inputRef,
}: {
  draft: CreateProjectBody;
  onChange: (draft: CreateProjectBody) => void;
  onBuild: () => void;
  /** Present while a run is active. */
  onStop: (() => void) | null;
  submitting: boolean;
  activeName: string | null;
  inputRef: RefObject<HTMLTextAreaElement | null>;
}) {
  const id = useId();
  const canBuild = draft.prompt.trim().length > 0 && !submitting;
  const setStack = (patch: Partial<StackOptions>) => onChange({ ...draft, stack: { ...draft.stack, ...patch } });

  return (
    <form
      className="flex flex-col gap-2 border-b p-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (canBuild) onBuild();
      }}
    >
      <div className="flex items-end gap-2">
        <label className="sr-only" htmlFor={`${id}-prompt`}>
          Describe your app
        </label>
        <Textarea
          className="max-h-32 min-h-16 flex-1"
          id={`${id}-prompt`}
          onChange={(event) => onChange({ ...draft, prompt: event.target.value })}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }
          }}
          placeholder="Describe your app… (Cmd/Ctrl+Enter to build)"
          ref={inputRef}
          value={draft.prompt}
        />
        <div className="flex flex-col gap-2">
          <Button disabled={!canBuild} type="submit">
            <HammerIcon aria-hidden /> Build App
          </Button>
          {onStop ? (
            <Button onClick={onStop} type="button" variant="destructive">
              <SquareIcon aria-hidden /> Stop
            </Button>
          ) : null}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        <div aria-label="Presets" className="flex flex-wrap gap-1" role="group">
          {PRESETS.map((preset) => (
            <Button
              key={preset.name}
              onClick={() => onChange({ ...draft, prompt: preset.prompt, stack: preset.stack })}
              size="xs"
              type="button"
              variant="outline"
            >
              {preset.name}
            </Button>
          ))}
        </div>
        <label className="flex items-center gap-1.5">
          Data
          <Select
            items={DATA_STORES}
            onValueChange={(value) => value && setStack({ dataStore: value as StackOptions["dataStore"] })}
            value={draft.stack.dataStore}
          >
            <SelectTrigger aria-label="Data store" size="sm">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(DATA_STORES).map(([value, label]) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </label>
        {(
          [
            ["charts", "Charts"],
            ["darkMode", "Dark mode"],
          ] as const
        ).map(([key, label]) => (
          <label className="flex items-center gap-1.5" key={key}>
            <Switch checked={draft.stack[key]} onCheckedChange={(checked) => setStack({ [key]: checked })} size="sm" />
            {label}
          </label>
        ))}
        <label className="flex items-center gap-1.5">
          Builder
          <Select
            items={MODELS}
            onValueChange={(value) => value && onChange({ ...draft, builderModel: value as BuilderModel })}
            value={draft.builderModel}
          >
            <SelectTrigger aria-label="Builder model" size="sm">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(MODELS).map(([value, label]) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </label>
        {activeName ? (
          <span className="ms-auto text-muted-foreground" role="status">
            Run active: {activeName}
          </span>
        ) : null}
      </div>
    </form>
  );
}
