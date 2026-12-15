import { useSyncExternalStore } from "react";

// Prerendered pages can be days old and in another time zone. Defer local
// dates only during hydration. Later tab changes can render them immediately.
const subscribe = () => () => {};
export function useDeviceTime(): boolean {
  return useSyncExternalStore(subscribe, () => true, () => false);
}
