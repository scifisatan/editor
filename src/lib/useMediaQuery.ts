import { useCallback, useSyncExternalStore } from "react";

/**
 * SSR-safe media query hook powered by `useSyncExternalStore`.
 *
 * Returns `false` on the server and during the first client render (so the
 * markup matches hydration), then syncs to the live query. The editor uses it
 * to switch between the desktop NLE shell and the mobile shell — the two are
 * mutually exclusive trees because each mounts a canvas-driven preview.
 */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (callback: () => void) => {
      const mql = window.matchMedia(query);
      mql.addEventListener("change", callback);
      return () => mql.removeEventListener("change", callback);
    },
    [query],
  );

  const getSnapshot = () => window.matchMedia(query).matches;
  const getServerSnapshot = () => false;

  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
