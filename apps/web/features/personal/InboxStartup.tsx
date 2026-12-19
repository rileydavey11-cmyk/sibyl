"use client";

import { useEffect } from "react";
import type { PersonalData } from "@open-gpt-live/protocol";
import { usePersonal } from "./client";
import { cachedMail, mergePage, restoreMail, saveMail } from "./mail-cache";
import { loadStartupInbox } from "./startup-inbox";

type Listener = (data: PersonalData) => void;
type Startup = {
  key: string;
  listeners: Set<Listener>;
  done: Promise<boolean>;
  latest?: PersonalData;
};
let active: Startup | undefined;

// Opening Mail during startup joins the same requests. Navigation away
// unsubscribes the screen without cancelling the app-level fetch.
export function joinStartup(key: string, show: Listener) {
  const run = active;
  if (!run || run.key !== key) return;
  run.listeners.add(show);
  if (run.latest) show(run.latest);
  return { done: run.done, leave: () => run.listeners.delete(show) };
}

export function InboxStartup({ cacheKey }: { cacheKey: string }) {
  const { connected, request } = usePersonal();
  useEffect(() => {
    if (!connected || !cacheKey) return;
    const run: Startup = { key: cacheKey, listeners: new Set(), done: Promise.resolve(false) };
    active = run;
    const live = () => active === run;
    const publish = (data: PersonalData) => {
      if (!live() || !data.accounts || !data.state) return;
      run.latest = data;
      const prior = cachedMail(cacheKey);
      saveMail(cacheKey, {
        pages: mergePage(prior?.pages ?? {}, "inbox", data, "refresh"),
        sources: data.accounts, state: data.state, aiAccounts: data.aiAccounts ?? []
      });
      for (const listener of run.listeners) listener(data);
    };
    run.done = Promise.race([restoreMail(cacheKey), new Promise(resolve => setTimeout(resolve, 100))])
      .then(() => loadStartupInbox(request, publish, live))
      // Run opt-in AI focus only on a foreground visit to Mail.
      .then(() => !!run.latest && !run.latest.aiAccounts?.length)
      .catch(() => false)
      .finally(() => { if (live()) active = undefined; });
    return () => { if (live()) active = undefined; };
  }, [cacheKey, connected, request]);
  return null;
}
