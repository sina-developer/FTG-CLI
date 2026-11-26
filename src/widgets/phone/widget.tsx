import { InputWidget } from "../shared";
import type { WidgetProps } from "../types";

export function Widget(props: WidgetProps) {
  return <InputWidget props={props} type="tel" inputMode="tel" autoComplete="tel" dir="ltr" />;
}
