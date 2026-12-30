"use client";

import { useCallback, useEffect, useState } from "react";

import { api, ApiError } from "@/components/dashboard/api";
import type { ProjectState } from "@/lib/types";

const POLL_MS = 4_000;

export function useFactoryProjects() {
  const [projects, setProjects] = useState<ProjectState[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [signedOut, setSignedOut] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const refresh = useCallback(
    () =>
      api.list().then(
        ({ projects }) => {
          setProjects(projects);
          setLoaded(true);
          setSignedOut(false);
          setLoadError(null);
        },
        (error: unknown) => {
          setLoaded(true);
          if (error instanceof ApiError && error.status === 401) setSignedOut(true);
          else setLoadError(error instanceof Error ? error.message : String(error));
        },
      ),
    [],
  );

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [refresh]);

  /** Runs an API action, shows its error, then re-reads the list. */
  const act = useCallback(
    async <T,>(action: () => Promise<T>): Promise<T | null> => {
      setActionError(null);
      try {
        return await action();
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) setSignedOut(true);
        else setActionError(error instanceof Error ? error.message : String(error));
        return null;
      } finally {
        await refresh();
      }
    },
    [refresh],
  );

  const dismissError = useCallback(() => setActionError(null), []);

  return { projects, loaded, signedOut, error: actionError ?? loadError, act, refresh, dismissError };
}
