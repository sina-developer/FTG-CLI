import { useSyncExternalStore } from "react";
import type { PermissionAdapter, PermissionStatus } from "../core/access";

/**
 * A permission adapter whose answers can change while the app runs: the usual case, where the
 * signed-in user's keys come from the backend. Create it once, pass it to
 * `<FtgProvider permissions={store}>`, and call `set` whenever the keys are (re)loaded. Every
 * form and table on screen follows.
 */
export type PermissionStore = PermissionAdapter & {
  /**
   * The user's keys are known: replace the whole set and mark it ready. `scope` says who they are
   * for (a user ID, with the company when there is one); when it differs from the last one, forms
   * and tables drop what was loaded and typed for the previous user.
   */
  set: (granted: Iterable<string> | "all", scope?: string) => void;
  /** Says who is looking now, when that is known before the keys are (sign-in, a company switch). */
  setScope: (scope: string) => void;
  /** "loading" while the keys are fetched again, "error" when that failed. Both deny everything protected. */
  setStatus: (status: PermissionStatus) => void;
  /** Forget everything (sign-out, switching user): nothing is granted and the status is "loading". */
  reset: () => void;
};

type Check = (key: string) => boolean;

function checkFor(granted: Iterable<string> | "all"): Check {
  if (granted === "all") return () => true;
  const keys = new Set(granted);
  return (key) => keys.has(key);
}

/**
 * Starts as "loading" (everything protected is denied) unless the keys are already known.
 *
 *   export const permissions = createPermissionStore();
 *   fetch("/me/permissions").then((r) => r.json()).then((keys) => permissions.set(keys));
 */
export function createPermissionStore(initial?: Iterable<string> | "all"): PermissionStore {
  let status: PermissionStatus = initial === undefined ? "loading" : "ready";
  // A new function per set, so screens that depend on it are drawn again.
  let check = checkFor(initial ?? []);
  const listeners = new Set<() => void>();
  const emit = () => listeners.forEach((listener) => listener());
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  };
  let scope = "";
  const readStatus = () => status;
  const readCheck = () => check;
  const readScope = () => scope;
  return {
    useStatus: () => useSyncExternalStore(subscribe, readStatus, readStatus),
    useCheck: () => useSyncExternalStore(subscribe, readCheck, readCheck),
    useScope: () => useSyncExternalStore(subscribe, readScope, readScope),
    set(granted, next) {
      check = checkFor(granted);
      status = "ready";
      if (next !== undefined) scope = next;
      emit();
    },
    setScope(next) {
      if (next === scope) return;
      scope = next;
      emit();
    },
    setStatus(next) {
      if (next === status) return;
      status = next;
      emit();
    },
    reset() {
      check = checkFor([]);
      status = "loading";
      emit();
    },
  };
}
