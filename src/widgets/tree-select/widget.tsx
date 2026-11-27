import { useMemo } from "react";
import { fromOption } from "../shared";
import type { WidgetProps } from "../types";
import { orderTree } from "./tree";

/** Items are plain text (a dropdown item can hold nothing else in every kit), so depth is shown with spaces that do not collapse. */
const INDENT = "    ";

export function Widget(props: WidgetProps) {
  const { ui, view, t } = props;
  const tree = useMemo(() => orderTree(props.options), [props.options]);
  // `leavesOnly`: a parent is a heading, not a choice (a posting goes to a leaf account).
  const leavesOnly = view.options?.leavesOnly === true;
  const current = props.value === null || props.value === undefined ? "" : String(props.value);
  const chosen = tree.find((option) => option.value === current);
  const placeholder = props.optionsLoading ? t("ftg.select.loading") : view.placeholder ? t(view.placeholder) : t("ftg.select.placeholder");

  return (
    <ui.Select
      value={current}
      disabled={props.disabled}
      onValueChange={(value) => {
        props.onChange(fromOption(props.field, value));
        props.onBlur();
      }}
    >
      <ui.SelectTrigger id={props.id} className="w-full" aria-invalid={props.invalid || undefined} aria-describedby={props.describedBy}>
        {/* The closed dropdown shows where the choice sits, not its indented line. */}
        <ui.SelectValue placeholder={placeholder}>{chosen ? chosen.path.join(" / ") : undefined}</ui.SelectValue>
      </ui.SelectTrigger>
      <ui.SelectContent>
        {tree.map((option) => (
          <ui.SelectItem key={option.value} value={option.value} disabled={leavesOnly && option.hasChildren}>
            {`${INDENT.repeat(option.depth)}${option.label}`}
          </ui.SelectItem>
        ))}
      </ui.SelectContent>
    </ui.Select>
  );
}
