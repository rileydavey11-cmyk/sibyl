import { useCallback, useEffect, useRef } from "react";
import { WS_EVENTS, type PersonalAction, type PersonalData } from "@open-gpt-live/protocol";
import { useGateway } from "../../lib/gateway";
import { useAppSession } from "../../lib/app-session";

let sequence = 0;
export function usePersonal() {
  const { send, subscribe, connected } = useGateway();
  const { currentWorkspaceId: workspaceId } = useAppSession();
  const pending = useRef(new Map<string, (data?: PersonalData, error?: string) => void>());
  useEffect(() => {
    const requests = pending.current;
    const unsubscribe = subscribe((m) => {
      if (m.type === WS_EVENTS.PERSONAL_RESULT && m.workspaceId === workspaceId)
        requests.get(m.requestId)?.(m.data, m.error);
    });
    return () => {
      unsubscribe();
      for (const finish of requests.values()) finish(undefined, "Connection changed. Refresh to check your changes.");
    };
  }, [subscribe, connected, workspaceId]);
  const request = useCallback(
    (action: PersonalAction, preview?: (data: PersonalData) => void) =>
      new Promise<PersonalData>((resolve, reject) => {
        const requestId = "personal-" + ++sequence;
        const timeout = setTimeout(
          () => finish(undefined, "Request timed out. Refresh to check your changes."),
          95000
        );
        function finish(data?: PersonalData, error?: string) {
          if (data?.previewOnly) return preview?.(data);
          clearTimeout(timeout);
          pending.current.delete(requestId);
          if (data) resolve(data);
          else reject(new Error(error || "Please try again."));
        }
        pending.current.set(requestId, finish);
        if (!send({ type: WS_EVENTS.PERSONAL_REQUEST, requestId, workspaceId, action }))
          finish(undefined, "Waiting for connection.");
      }),
    [send, workspaceId]
  );
  return { request, connected };
}
