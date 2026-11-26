import type { ModelDef } from "../../core/types";

const CHILD_NAMES = ["children", "items", "nodes", "subRows", "childs", "subItems"];
const PARENT_NAME = /^parent(_?id|_?code|_?key)?$/i;

/**
 * Where a row's children are, read from the row schema: a list of rows of the same kind inside
 * each row (`children`), or a field that names the parent row (`parentId`). Undefined when
 * the rows have neither.
 */
export function detectTree(model: ModelDef, rowId: string): { children: string } | { parent: string } | undefined {
  const fields = Object.entries(model.fields);
  const names = new Set(Object.keys(model.fields));
  const lists = fields.filter(([, field]) => {
    if (field.type !== "array" || field.items?.type !== "object") return false;
    const inner = Object.keys(field.items.fields ?? {});
    // The same kind of row: it has the row's ID and mostly the row's own fields.
    return inner.includes(rowId) && inner.filter((name) => names.has(name)).length >= Math.ceil(names.size / 2);
  });
  const list = lists.find(([name]) => CHILD_NAMES.includes(name)) ?? lists[0];
  if (list) return { children: list[0] };
  for (const [name, field] of fields) {
    if (!PARENT_NAME.test(name)) continue;
    if (field.type === "string" || field.type === "integer" || field.type === "number") return { parent: name };
    if (field.type === "object" && field.fields?.[rowId]) return { parent: `${name}.${rowId}` };
  }
  return undefined;
}
