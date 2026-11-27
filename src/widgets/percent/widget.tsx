import { NumberInput } from "../number/number-input";
import type { WidgetProps } from "../types";

export function Widget(props: WidgetProps) {
  return (
    <div className="flex items-center gap-2">
      <NumberInput {...props} />
      <span aria-hidden="true" className="text-sm text-muted-foreground">
        %
      </span>
    </div>
  );
}
