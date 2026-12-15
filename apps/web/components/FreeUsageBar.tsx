import { useEffect, useState } from "react";
import type { FreeRequests } from "@open-gpt-live/protocol";

const minute = 60_000;

export function FreeUsageBar({ quota, connected, refresh }: {
  quota?: FreeRequests | null;
  connected: boolean;
  refresh: () => void;
}) {
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    if (!connected) return;
    let timer: number;
    // Align to minute boundaries so the countdown and UTC rollover stay in sync.
    // iOS can suspend timers while the app is in the background.
    function tick(forceRefresh = false, initial = false) {
      window.clearTimeout(timer);
      if (document.hidden) return;
      const time = Date.now();
      setNow(time);
      if (forceRefresh || (!initial && Math.floor(time / minute) % 5 === 0)) refresh();
      timer = window.setTimeout(tick, minute - (time % minute));
    }
    const resume = () => tick(true);
    // The Worker already checks on connection and after each answer.
    tick(process.env.NEXT_PUBLIC_ZENITH_WORKER !== "1", true);
    document.addEventListener("visibilitychange", resume);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [connected, refresh]);

  if (!connected || !quota || quota.resetsAt <= now) {
    return (
      <div className="freeUsage">
        {!connected ? "Waiting for connection…" : quota === null ? (
          <button type="button" onClick={refresh}>Free usage unavailable · Retry</button>
        ) : "Checking free usage…"}
      </div>
    );
  }

  const { remaining, limit, resetsAt } = quota;
  const minutes = Math.ceil((resetsAt - now) / minute);
  const countdown = minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${minutes}m`;
  const reset = new Date(resetsAt);
  const localTime = reset.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const level = remaining === 0 ? "empty" : remaining <= limit * 0.2 ? "low" : "normal";

  return (
    <div className="freeUsage" data-level={level}>
      <div className="freeUsageInfo">
        <strong>{remaining}/{limit} requests left</strong>
        <span>Resets in {countdown} · <time dateTime={reset.toISOString()}>{localTime}</time></span>
      </div>
      <div className="freeUsageTrack" role="meter" aria-label="Free requests left today"
        aria-valuemin={0} aria-valuemax={limit} aria-valuenow={remaining}>
        <div style={{ width: `${100 * remaining / limit}%` }} />
      </div>
    </div>
  );
}
