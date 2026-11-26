import { NumberInput } from "../number/number-input";
import type { WidgetProps } from "../types";

export function Widget(props: WidgetProps) {
  const currency = props.field.money?.currency;
  return (
    <div className="flex items-center gap-2">
      <NumberInput {...props} />
      {currency ? <span className="text-sm text-muted-foreground">{currency}</span> : null}
    </div>
  );
}
