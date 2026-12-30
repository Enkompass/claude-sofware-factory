"use client";

import { XIcon } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { api } from "@/components/dashboard/api";
import { Chat } from "@/components/dashboard/chat";
import { Files } from "@/components/dashboard/files";
import { HistorySidebar } from "@/components/dashboard/history-sidebar";
import { LogDrawer } from "@/components/dashboard/log-drawer";
import { Pipeline } from "@/components/dashboard/pipeline";
import { Preview } from "@/components/dashboard/preview";
import { PromptBar } from "@/components/dashboard/prompt-bar";
import { ThemeToggle } from "@/components/dashboard/theme-toggle";
import { Button } from "@/components/ui/button";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useFactoryEvents } from "@/hooks/use-factory-events";
import { useFactoryProjects } from "@/hooks/use-factory-projects";
import { useIsMobile } from "@/hooks/use-is-mobile";
import type { CreateProjectBody } from "@/lib/types";

const EMPTY_DRAFT: CreateProjectBody = {
  prompt: "",
  stack: { dataStore: "sqlite", charts: false, darkMode: true },
  builderModel: "sonnet",
};

export function Dashboard() {
  const { projects, loaded, signedOut, error, act, refresh, dismissError } = useFactoryProjects();
  // undefined: follow the active or newest project. null: composing a new app.
  const [choice, setChoice] = useState<string | null | undefined>(undefined);
  const [draft, setDraft] = useState(EMPTY_DRAFT);
  const [submitting, setSubmitting] = useState(false);
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const isMobile = useIsMobile();

  const active = projects.find((p) => p.status === "building" || p.status === "queued" || p.activeRunId) ?? null;
  const slug = choice === undefined ? (active?.slug ?? projects[0]?.slug ?? null) : choice;
  const project = projects.find((p) => p.slug === slug) ?? null;

  // The list request tells apart "signed out" from "server down".
  const onConnectionError = useCallback(() => void refresh(), [refresh]);
  const { state, connected } = useFactoryEvents(project?.slug ?? null, onConnectionError);

  useEffect(() => {
    if (state.projectVersion) void refresh();
  }, [state.projectVersion, refresh]);

  const building = project !== null && project === active;
  // During an iteration the dev server stays up, so keep showing it for hot reload.
  // A failed change keeps its server recorded and running, so keep showing that too.
  const serverUp =
    project?.status === "running" ||
    (project?.status === "failed" && !!project.server) ||
    (building && state.server?.state === "running");
  const port = serverUp ? (state.server?.port ?? project?.port ?? null) : null;
  const built = project?.status === "running" || state.built;
  const chatDisabled = !project
    ? "Select an app first"
    : active
      ? "Wait for the active run to finish"
      : built
        ? null
        : "Available once the app is built";

  const select = (next: string | null) => {
    setChoice(next);
    dismissError();
    if (next === null) {
      setDraft(EMPTY_DRAFT);
      promptRef.current?.focus();
    }
  };

  const build = async () => {
    setSubmitting(true);
    const created = await act(() => api.create({ ...draft, prompt: draft.prompt.trim() }));
    setSubmitting(false);
    if (created) {
      setChoice(created.project.slug);
      setDraft(EMPTY_DRAFT);
    }
  };

  const stop = (target: string) => void act(() => api.stop(target));

  return (
    <SidebarProvider className="h-svh overflow-hidden">
      <HistorySidebar
        loaded={loaded}
        onDelete={(target) =>
          void act(() => api.remove(target)).then((ok) => {
            if (ok && target === slug) setChoice(undefined);
          })
        }
        onRebuild={(target) => {
          setChoice(target);
          void act(() => api.run(target, { kind: "rebuild" }));
        }}
        onSelect={select}
        projects={projects}
        selected={slug}
      />
      <SidebarInset className="min-w-0 overflow-y-auto">
        <header className="flex items-center gap-2 border-b px-3 py-1.5">
          <SidebarTrigger />
          <h1 className="min-w-0 flex-1 truncate text-sm font-semibold">
            {project ? project.name : "Mission Control"}
          </h1>
          <ThemeToggle />
        </header>

        {signedOut ? (
          <p className="border-b bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">
            You are not signed in. Open the sign-in link printed in the terminal where you started the factory.
          </p>
        ) : null}
        {error ? (
          <div className="flex items-center gap-2 border-b bg-destructive/10 px-3 py-1 text-sm text-destructive" role="alert">
            <p className="min-w-0 flex-1 break-words">{error}</p>
            <Button aria-label="Dismiss error" onClick={dismissError} size="icon-xs" variant="ghost">
              <XIcon aria-hidden />
            </Button>
          </div>
        ) : null}
        {project?.error && project.status === "failed" ? (
          <p className="max-h-20 overflow-auto border-b px-3 py-1 text-sm break-words whitespace-pre-wrap text-destructive">
            {project.error}
          </p>
        ) : null}

        <PromptBar
          activeName={active?.name ?? null}
          draft={draft}
          inputRef={promptRef}
          onBuild={() => void build()}
          onChange={setDraft}
          onStop={active ? () => stop(active.slug) : null}
          submitting={submitting}
        />
        <Pipeline state={state} />

        <div className={isMobile ? "h-[70rem] shrink-0" : "min-h-96 flex-1"}>
          <ResizablePanelGroup orientation="vertical">
            <ResizablePanel defaultSize="68%" minSize="30%">
              <ResizablePanelGroup orientation={isMobile ? "vertical" : "horizontal"}>
                <ResizablePanel defaultSize="68%" minSize="30%">
                  <Tabs className="h-full gap-0" defaultValue="preview">
                    <TabsList className="m-1">
                      <TabsTrigger value="preview">Preview</TabsTrigger>
                      <TabsTrigger value="files">Files</TabsTrigger>
                    </TabsList>
                    {/* Kept mounted so switching tabs does not reload the app. */}
                    <TabsContent className="min-h-0 border-t" keepMounted value="preview">
                      <Preview
                        key={slug}
                        onStop={project && !active ? () => stop(project.slug) : null}
                        port={port}
                      />
                    </TabsContent>
                    <TabsContent className="min-h-0 border-t" value="files">
                      {project ? (
                        <Files key={project.slug} slug={project.slug} version={state.filesVersion} />
                      ) : (
                        <p className="p-3 text-muted-foreground">Select an app to browse its files.</p>
                      )}
                    </TabsContent>
                  </Tabs>
                </ResizablePanel>
                <ResizableHandle withHandle />
                <ResizablePanel defaultSize="32%" minSize="20%">
                  <Chat
                    disabledReason={chatDisabled}
                    key={slug}
                    onSend={async (request) =>
                      project !== null &&
                      (await act(() => api.run(project.slug, { kind: "iterate", request }))) !== null
                    }
                    turns={state.chat}
                  />
                </ResizablePanel>
              </ResizablePanelGroup>
            </ResizablePanel>
            <ResizableHandle withHandle />
            <ResizablePanel collapsible collapsedSize={28} defaultSize="32%" minSize="15%">
              <LogDrawer connected={project ? connected : null} key={slug} logs={state.logs} />
            </ResizablePanel>
          </ResizablePanelGroup>
        </div>
      </SidebarInset>
    </SidebarProvider>
  );
}
