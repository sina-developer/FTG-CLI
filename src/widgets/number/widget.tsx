import type { WidgetProps } from "../types";
import { NumberInput } from "./number-input";

export function Widget(props: WidgetProps) {
  return <NumberInput {...props} />;
}
