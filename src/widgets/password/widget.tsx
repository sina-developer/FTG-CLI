import { InputWidget } from "../shared";
import type { WidgetProps } from "../types";

export function Widget(props: WidgetProps) {
  return <InputWidget props={props} type="password" autoComplete="new-password" dir="ltr" />;
}
