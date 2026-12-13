"use client";

import { useEffect } from "react";
import { useAuthState } from "./app-session";
import { fetchOnboarding } from "../features/onboarding/api";

const OFFERED = "sibyl.onboarding.setupOffered";

export function useOwnerSetup(enabled: boolean): void {
  const { me } = useAuthState();
  useEffect(() => {
    if (!enabled || !me?.authenticated || me.principal !== "local" || !me.setupAvailable) return;
    let cancelled = false;
    async function offerSetup() {
      try {
        if (localStorage.getItem(OFFERED)) return;
        const view = await fetchOnboarding();
        if (cancelled || !view.fresh) return;
        localStorage.setItem(OFFERED, "1");
        window.location.replace("/setup");
      } catch {
        // Avoid redirect loops if storage is unavailable. Setup remains available at /setup.
      }
    }
    void offerSetup();
    return () => { cancelled = true; };
  }, [enabled, me]);
}
