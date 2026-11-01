import { useCallback, useEffect, useState } from "react";
import { apiRequest } from "./api.js";
import { useAuthStore } from "../store/useAppStore.js";

export function useApiResource(path, { events = [], initialData = null, enabled = true } = {}) {
  const authenticated = useAuthStore((state) => state.state === "authenticated");
  const demo = useAuthStore((state) => state.demo);
  const [data, setData] = useState(initialData);
  const [loading, setLoading] = useState(Boolean(enabled && authenticated && !demo));
  const [error, setError] = useState("");

  const reload = useCallback(async () => {
    if (!enabled || !authenticated || demo) {
      setLoading(false);
      return null;
    }
    setLoading(true);
    try {
      const next = await apiRequest(path);
      setData(next);
      setError("");
      return next;
    } catch (cause) {
      setError(cause.message || "Could not load this view.");
      return null;
    } finally {
      setLoading(false);
    }
  }, [authenticated, demo, enabled, path]);

  useEffect(() => {
    reload();
  }, [reload]);

  useEffect(() => {
    if (!events.length) return undefined;
    const handler = (event) => {
      if (events.includes(event.detail?.type)) reload();
    };
    window.addEventListener("spectra:update", handler);
    return () => window.removeEventListener("spectra:update", handler);
  }, [events, reload]);

  return { data, setData, loading, error, reload };
}
