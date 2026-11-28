import type { WidgetProps } from "../types";
import { Upload } from "./upload";

export function Widget(props: WidgetProps) {
  return <Upload props={props} />;
}
