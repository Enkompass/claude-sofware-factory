"use client";

import { ExternalLinkIcon, PlusIcon, RotateCwIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";

import { Badge, type BadgeVariant } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import type { ProjectState, ProjectStatus } from "@/lib/types";

const STATUS: Record<ProjectStatus, { label: string; variant: BadgeVariant }> = {
  queued: { label: "Queued", variant: "info" },
  building: { label: "Building", variant: "warning" },
  running: { label: "Running", variant: "success" },
  failed: { label: "Failed", variant: "destructive" },
  stopped: { label: "Stopped", variant: "secondary" },
};

export const appUrl = (port: number) => `http://localhost:${port}`;

export function HistorySidebar({
  projects,
  loaded,
  selected,
  onSelect,
  onRebuild,
  onDelete,
}: {
  projects: ProjectState[];
  loaded: boolean;
  selected: string | null;
  onSelect: (slug: string | null) => void;
  onRebuild: (slug: string) => void;
  onDelete: (slug: string) => void;
}) {
  const [doomed, setDoomed] = useState<ProjectState | null>(null);

  return (
    <Sidebar>
      <SidebarHeader>
        <p className="px-2 pt-1 text-sm font-semibold">AI App Factory</p>
        <Button onClick={() => onSelect(null)} size="sm" variant="outline">
          <PlusIcon aria-hidden /> New app
        </Button>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupLabel>History</SidebarGroupLabel>
          {loaded && projects.length === 0 ? (
            <p className="px-2 text-sm text-muted-foreground">No apps yet.</p>
          ) : null}
          <SidebarMenu className="gap-1">
            {projects.map((project) => {
              const status = STATUS[project.status];
              const busy = project.status === "building" || project.status === "queued";
              const url = project.status === "running" && project.port ? appUrl(project.port) : null;
              return (
                <SidebarMenuItem key={project.slug}>
                  <SidebarMenuButton
                    aria-current={selected === project.slug ? "page" : undefined}
                    isActive={selected === project.slug}
                    onClick={() => onSelect(project.slug)}
                  >
                    <span title={project.prompt}>{project.name}</span>
                  </SidebarMenuButton>
                  <div className="flex items-center gap-1 px-2 pb-1">
                    <Badge variant={status.variant}>{status.label}</Badge>
                    {project.port ? (
                      <span className="font-mono text-xs text-muted-foreground">:{project.port}</span>
                    ) : null}
                    <span className="ms-auto flex">
                      {url ? (
                        <a
                          aria-label={`Open ${project.name} in a new tab`}
                          className={buttonVariants({ size: "icon-xs", variant: "ghost" })}
                          href={url}
                          rel="noopener noreferrer"
                          target="_blank"
                          title="Open app"
                        >
                          <ExternalLinkIcon aria-hidden />
                        </a>
                      ) : null}
                      <Button
                        aria-label={`Rebuild ${project.name}`}
                        disabled={busy}
                        onClick={() => onRebuild(project.slug)}
                        size="icon-xs"
                        title="Rebuild"
                        variant="ghost"
                      >
                        <RotateCwIcon aria-hidden />
                      </Button>
                      <Button
                        aria-label={`Delete ${project.name}`}
                        disabled={busy}
                        onClick={() => setDoomed(project)}
                        size="icon-xs"
                        title="Delete"
                        variant="ghost"
                      >
                        <Trash2Icon aria-hidden />
                      </Button>
                    </span>
                  </div>
                </SidebarMenuItem>
              );
            })}
          </SidebarMenu>
        </SidebarGroup>
      </SidebarContent>
      <Dialog onOpenChange={(open) => !open && setDoomed(null)} open={doomed !== null}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete {doomed?.name}?</DialogTitle>
            <DialogDescription>
              This stops its server and removes the workspace and history. It cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button onClick={() => setDoomed(null)} variant="outline">
              Cancel
            </Button>
            <Button
              onClick={() => {
                if (doomed) onDelete(doomed.slug);
                setDoomed(null);
              }}
              variant="destructive"
            >
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Sidebar>
  );
}
