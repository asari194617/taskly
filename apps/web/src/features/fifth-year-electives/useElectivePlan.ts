import { useEffect, useRef, useState } from "react";
import { gql } from "@/lib/graphql";
import { EMPTY_PLAN, parsePlan, type Plan } from "./plan";

type Status = "loading" | "unavailable" | "ready" | "saving" | "failed" | "conflict";

async function readPlan(signal?: AbortSignal) {
  const { fifthYearElectivePlan } = await gql<{
    fifthYearElectivePlan: { revision: number; selection: string };
  }>("query { fifthYearElectivePlan { revision selection } }", undefined, {
    signal, redirectOnUnauthorized: false,
  });
  return fifthYearElectivePlan;
}

export function useElectivePlan() {
  const [plan, setPlan] = useState(EMPTY_PLAN);
  const [status, setStatus] = useState<Status>("loading");
  const revision = useRef(0);
  const pending = useRef<Plan | null>(null);
  const writing = useRef(false);
  const conflicted = useRef(false);

  async function load(signal?: AbortSignal) {
    setStatus("loading");
    try {
      const saved = await readPlan(signal);
      if (signal?.aborted) return;
      revision.current = saved.revision;
      pending.current = null;
      conflicted.current = false;
      setPlan(parsePlan(saved.selection));
      setStatus("ready");
    } catch {
      if (!signal?.aborted) setStatus(conflicted.current ? "conflict" : "unavailable");
    }
  }

  useEffect(() => {
    const request = new AbortController();
    void load(request.signal);
    return () => request.abort();
  }, []);

  useEffect(() => {
    function warnBeforeLeaving(event: BeforeUnloadEvent) {
      if (!pending.current && !writing.current) return;
      event.preventDefault();
    }
    window.addEventListener("beforeunload", warnBeforeLeaving);
    return () => window.removeEventListener("beforeunload", warnBeforeLeaving);
  }, []);

  async function save() {
    if (writing.current || conflicted.current) return;
    writing.current = true;
    try {
      while (pending.current) {
        const snapshot = pending.current;
        pending.current = null;
        setStatus("saving");
        try {
          const result = await gql<{ saveFifthYearElectivePlan: number }>(
            "mutation($revision: Int!, $selection: String!) { saveFifthYearElectivePlan(revision: $revision, selection: $selection) }",
            { revision: revision.current, selection: JSON.stringify(snapshot) },
            { redirectOnUnauthorized: false },
          );
          revision.current = result.saveFifthYearElectivePlan;
        } catch (error) {
          pending.current ??= snapshot;
          conflicted.current = error instanceof Error && error.message === "elective selection has changed";
          setStatus(conflicted.current ? "conflict" : "failed");
          return;
        }
      }
      setStatus("ready");
    } finally {
      writing.current = false;
    }
  }

  function update(next: Plan) {
    setPlan(next);
    pending.current = next;
    void save();
  }

  return { plan, status, update, retry: save, reload: load };
}
