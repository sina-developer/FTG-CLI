import type { AccessDef, PermissionAdapter } from "../core/access";
import { useFtg } from "./context";

const allowAll = () => true;
const denyAll = () => false;
/** Stands in when the project gave no adapter, so the same hooks run on every render. */
const noAdapter: PermissionAdapter = { useStatus: () => "ready", useCheck: () => denyAll };
const reported = new Set<string>();
const noScope = () => "";

/**
 * Who the user's permissions are for right now ("" when the app does not say). Forms and tables
 * keep what they load under it, and start over when it changes.
 */
export function useScope(): string {
  const { permissions } = useFtg();
  return (permissions?.useScope ?? noScope)();
}

export type Guard = {
  /** The entity's access rules, when it has any. */
  access?: AccessDef;
  /**
   * - `open`: the entity has no access rules; nothing is restricted.
   * - `ready`: rules apply and the user's permissions are known.
   * - `loading` / `error`: permissions are not known, so everything protected is denied.
   * - `missing`: rules exist but the project supplied no permission adapter. Denied, never allowed.
   */
  status: "open" | "ready" | "loading" | "error" | "missing";
  can: (key: string) => boolean;
};

/** The permission state for one entity's forms and tables. Denies whenever it cannot be sure. */
export function useGuard(entity: string): Guard {
  const { permissions, access } = useFtg();
  const adapter = permissions ?? noAdapter;
  const status = adapter.useStatus();
  const check = adapter.useCheck();
  const rules = access[entity];
  if (!rules) return { status: "open", can: allowAll };
  if (!permissions) {
    if (!reported.has(entity)) {
      reported.add(entity);
      console.error(`ftg: "${entity}" has access rules, but <FtgProvider> was given no \`permissions\` adapter. Its forms and tables are denied until one is passed.`);
    }
    return { access: rules, status: "missing", can: denyAll };
  }
  return { access: rules, status, can: status === "ready" ? check : denyAll };
}
