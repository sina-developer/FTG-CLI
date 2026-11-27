import type { Option } from "../types";

export type TreeOption = Option & {
  depth: number;
  /** Labels from the top of the tree down to this option. */
  path: string[];
  /** Other options sit under it. */
  hasChildren: boolean;
};

/**
 * Options in the order a tree is read: each one followed by everything under it. An option
 * whose parent is not in the list (or that names itself) is shown at the top level, so a broken
 * link never hides a choice.
 */
export function orderTree(options: Option[]): TreeOption[] {
  const known = new Set(options.map((option) => option.value));
  const children = new Map<string, Option[]>();
  const roots: Option[] = [];
  for (const option of options) {
    const parent = option.parent;
    if (parent === undefined || parent === "" || parent === option.value || !known.has(parent)) roots.push(option);
    else children.set(parent, [...(children.get(parent) ?? []), option]);
  }
  const out: TreeOption[] = [];
  const seen = new Set<string>();
  const visit = (option: Option, depth: number, trail: string[]) => {
    // A loop in the data (a is under b, b is under a) ends here.
    if (seen.has(option.value)) return;
    seen.add(option.value);
    const under = children.get(option.value) ?? [];
    const path = [...trail, option.label];
    out.push({ ...option, depth, path, hasChildren: under.length > 0 });
    for (const child of under) visit(child, depth + 1, path);
  };
  for (const root of roots) visit(root, 0, []);
  // Whatever a loop kept out of reach is still a choice.
  for (const option of options) if (!seen.has(option.value)) visit(option, 0, []);
  return out;
}
