"use client";

import { ExternalLinkIcon, RefreshCwIcon, SquareIcon } from "lucide-react";
import { useState } from "react";

import { appUrl } from "@/components/dashboard/history-sidebar";
import { Button, buttonVariants } from "@/components/ui/button";

export function Preview({ port, onStop }: { port: number | null; onStop: (() => void) | null }) {
  const [reload, setReload] = useState(0);

  if (!port) {
    return (
      <p className="flex h-full items-center justify-center p-6 text-center text-sm text-muted-foreground">
        The preview appears here once the app is running.
      </p>
    );
  }
  const url = appUrl(port);
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-1 border-b px-2 py-1">
        <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground">{url}</span>
        <Button aria-label="Refresh preview" onClick={() => setReload((n) => n + 1)} size="icon-xs" variant="ghost">
          <RefreshCwIcon aria-hidden />
        </Button>
        <a
          aria-label="Open preview in a new tab"
          className={buttonVariants({ size: "icon-xs", variant: "ghost" })}
          href={url}
          rel="noopener noreferrer"
          target="_blank"
        >
          <ExternalLinkIcon aria-hidden />
        </a>
        {onStop ? (
          <Button onClick={onStop} size="xs" variant="ghost">
            <SquareIcon aria-hidden /> Stop server
          </Button>
        ) : null}
      </div>
      {/* The preview is another origin (localhost, not 127.0.0.1); top navigation stays blocked. */}
      <iframe
        className="min-h-0 w-full flex-1 bg-white"
        key={`${port}-${reload}`}
        sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
        src={url}
        title="Live app preview"
      />
    </div>
  );
}
