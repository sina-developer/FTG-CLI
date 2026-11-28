import type { Condition, Rule } from "../core/types";

export function isEmpty(value: unknown): boolean {
  return value === undefined || value === null || value === "" || (Array.isArray(value) && value.length === 0);
}

/** Evaluates a declarative condition against form values. Deliberately small; anything more is a named function. */
export function evaluate(condition: Condition, values: Record<string, unknown>): boolean {
  if ("and" in condition) return condition.and.every((c) => evaluate(c, values));
  if ("or" in condition) return condition.or.some((c) => evaluate(c, values));
  const value = values[condition.field];
  switch (condition.op) {
    case "eq":
      return value === condition.value;
    case "neq":
      return value !== condition.value;
    case "gt":
      return typeof value === "number" && typeof condition.value === "number" && value > condition.value;
    case "lt":
      return typeof value === "number" && typeof condition.value === "number" && value < condition.value;
    case "in":
      return condition.value.includes(value);
    case "empty":
      return isEmpty(value);
    case "notEmpty":
      return !isEmpty(value);
  }
}

export type FieldState = { visible: boolean; disabled: boolean; required: boolean | undefined };

/** Resolves the rules for one field. `required` is undefined when no rule decides it. */
export function fieldState(rules: Rule[] | undefined, name: string, values: Record<string, unknown>): FieldState {
  const state: FieldState = { visible: true, disabled: false, required: undefined };
  for (const rule of rules ?? []) {
    if (rule.field !== name) continue;
    if (rule.visibleWhen && !evaluate(rule.visibleWhen, values)) state.visible = false;
    if (rule.disabledWhen && evaluate(rule.disabledWhen, values)) state.disabled = true;
    if (rule.requiredWhen) state.required = evaluate(rule.requiredWhen, values);
  }
  return state;
}

/**
 * The rules the columns of list fields carry, as rules of the form: one per column that has
 * any, under the name `<list>.<column>`. Their conditions read the fields of one line.
 */
export function lineRules(views: { name: string; columns?: { name: string; visibleWhen?: Condition; disabledWhen?: Condition; requiredWhen?: Condition }[] }[]): Rule[] {
  const out: Rule[] = [];
  for (const view of views) {
    for (const column of view.columns ?? []) {
      if (!column.visibleWhen && !column.disabledWhen && !column.requiredWhen) continue;
      out.push({ field: `${view.name}.${column.name}`, ...(column.visibleWhen ? { visibleWhen: column.visibleWhen } : {}), ...(column.disabledWhen ? { disabledWhen: column.disabledWhen } : {}), ...(column.requiredWhen ? { requiredWhen: column.requiredWhen } : {}) });
    }
  }
  return out;
}

/** Field names a set of rules reads, so the form re-renders only when those change. */
export function ruleDependencies(rules: Rule[] | undefined): string[] {
  const names = new Set<string>();
  const visit = (condition: Condition | undefined) => {
    if (!condition) return;
    if ("and" in condition) condition.and.forEach(visit);
    else if ("or" in condition) condition.or.forEach(visit);
    else names.add(condition.field);
  };
  for (const rule of rules ?? []) {
    visit(rule.visibleWhen);
    visit(rule.disabledWhen);
    visit(rule.requiredWhen);
  }
  return [...names];
}
