import { Upload } from "../file/upload";
import type { WidgetProps } from "../types";

export function Widget(props: WidgetProps) {
  return <Upload props={props} image />;
}
