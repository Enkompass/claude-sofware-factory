"use client";

import { useEffect, useState } from "react";

import { api } from "@/components/dashboard/api";
import type { TreeNode } from "@/lib/types";

const DEBOUNCE_MS = 400;

type File = { slug: string; path: string; content: string; truncated: boolean };

/** File tree and the open file, re-read (debounced) whenever `version` changes. */
export function useFactoryFiles(slug: string, path: string | null, version: number) {
  const [tree, setTree] = useState<TreeNode[] | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [treeError, setTreeError] = useState<string | null>(null);
  const [fileError, setFileError] = useState<{ path: string; message: string } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      api.tree(slug, controller.signal).then(
        ({ tree }) => {
          setTree(tree);
          setTreeError(null);
        },
        (error: Error) => {
          if (!controller.signal.aborted) setTreeError(error.message);
        },
      );
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [slug, version]);

  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      api.file(slug, path, controller.signal).then(
        ({ content, truncated }) => {
          setFile({ slug, path, content, truncated });
          setFileError(null);
        },
        (error: Error) => {
          if (!controller.signal.aborted) setFileError({ path, message: error.message });
        },
      );
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [slug, path, version]);

  return {
    tree,
    treeError,
    file: file?.slug === slug && file.path === path ? file : null,
    fileError: fileError?.path === path ? fileError.message : null,
  };
}
