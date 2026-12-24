"use client";

import { useCallback, useEffect, useState } from "react";
import { ssoProblem } from "@/lib/team/signin";

/** One thing at a time: runs it, keeps the page's buttons busy, and holds on to the error. */
export function useStep() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async (work: () => Promise<unknown>): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (err) {
      setError(err instanceof Error ? err.message : "That didn’t work. Try again.");
    }
    setBusy(false);
  }, []);
  return { busy, error, run };
}

/** What the trip to the sign-in service came to. Read once, then taken out of the address. */
export function useSsoResult(): { ok: boolean; problem: string | null } {
  const [result, setResult] = useState<string | null>(null);
  useEffect(() => {
    const url = new URL(window.location.href);
    const found = url.searchParams.get("sso");
    if (!found) return;
    setResult(found);
    url.searchParams.delete("sso");
    window.history.replaceState(window.history.state, "", url);
  }, []);
  return { ok: result === "ok", problem: ssoProblem(result) };
}
