"use client";

import { ChevronRightIcon, FileIcon, FolderIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import {
  CodeBlock,
  CodeBlockActions,
  CodeBlockContent,
  CodeBlockCopyButton,
  CodeBlockHeader,
  CodeBlockLine,
  CodeBlockTitle,
} from "@/components/ui/code-block";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { useFactoryFiles } from "@/hooks/use-factory-files";
import { useHighlightedCode } from "@/hooks/use-highlighted-code";
import type { TreeNode } from "@/lib/types";

const HIGHLIGHT_LIMIT = 100_000;

// shadcn.io "File Tree" pattern: Collapsible folders and Button rows.
function Tree({
  nodes,
  open,
  selected,
  onToggle,
  onSelect,
}: {
  nodes: TreeNode[];
  open: ReadonlySet<string>;
  selected: string | null;
  onToggle: (path: string) => void;
  onSelect: (path: string) => void;
}) {
  return (
    <ul>
      {nodes.map((node) => (
        <li key={node.path}>
          {node.type === "dir" ? (
            <Collapsible onOpenChange={() => onToggle(node.path)} open={open.has(node.path)}>
              <CollapsibleTrigger render={<Button className="w-full justify-start font-normal" size="xs" variant="ghost" />}>
                <ChevronRightIcon aria-hidden className="group-aria-expanded/button:rotate-90" />
                <FolderIcon aria-hidden />
                <span className="truncate">{node.name}</span>
              </CollapsibleTrigger>
              <CollapsibleContent>
                <div className="ps-3">
                  <Tree nodes={node.children ?? []} onSelect={onSelect} onToggle={onToggle} open={open} selected={selected} />
                </div>
              </CollapsibleContent>
            </Collapsible>
          ) : (
            <Button
              aria-current={selected === node.path ? "true" : undefined}
              className="w-full justify-start ps-6 font-normal aria-[current]:bg-accent"
              onClick={() => onSelect(node.path)}
              size="xs"
              variant="ghost"
            >
              <FileIcon aria-hidden />
              <span className="truncate">{node.name}</span>
            </Button>
          )}
        </li>
      ))}
    </ul>
  );
}

function Viewer({ path, content, truncated }: { path: string; content: string; truncated: boolean }) {
  const extension = path.slice(path.lastIndexOf(".") + 1);
  const lines = useHighlightedCode(content, content.length > HIGHLIGHT_LIMIT ? "text" : extension);
  return (
    <CodeBlock className="h-full rounded-none border-0" size="sm">
      <CodeBlockHeader>
        <CodeBlockTitle className="flex-1 truncate">
          {path}
          {truncated ? " (truncated)" : ""}
        </CodeBlockTitle>
        <CodeBlockActions>
          <CodeBlockCopyButton value={content} />
        </CodeBlockActions>
      </CodeBlockHeader>
      <CodeBlockContent className="flex-1" lineNumbers>
        {lines.map((line, index) => (
          <CodeBlockLine key={index}>{line}</CodeBlockLine>
        ))}
      </CodeBlockContent>
    </CodeBlock>
  );
}

export function Files({ slug, version }: { slug: string; version: number }) {
  const [selected, setSelected] = useState<string | null>(null);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set(["src", "src/app"]));
  const { tree, treeError, file, fileError } = useFactoryFiles(slug, selected, version);

  const toggle = (path: string) =>
    setOpen((current) => {
      const next = new Set(current);
      if (!next.delete(path)) next.add(path);
      return next;
    });

  return (
    <div className="flex h-full min-h-0">
      <nav aria-label="Workspace files" className="w-52 shrink-0 overflow-auto border-e p-1">
        {treeError ? <p className="p-1 text-xs text-destructive" role="alert">{treeError}</p> : null}
        {tree ? (
          tree.length ? (
            <Tree nodes={tree} onSelect={setSelected} onToggle={toggle} open={open} selected={selected} />
          ) : (
            <p className="p-1 text-xs text-muted-foreground">No files yet.</p>
          )
        ) : treeError ? null : (
          <p className="p-1 text-xs text-muted-foreground">Loading files…</p>
        )}
      </nav>
      <div className="min-w-0 flex-1">
        {fileError ? (
          <p className="p-3 text-sm text-destructive" role="alert">{fileError}</p>
        ) : file ? (
          <Viewer content={file.content} key={file.path} path={file.path} truncated={file.truncated} />
        ) : (
          <p className="p-3 text-sm text-muted-foreground">{selected ? "Loading…" : "Select a file to view it."}</p>
        )}
      </div>
    </div>
  );
}
