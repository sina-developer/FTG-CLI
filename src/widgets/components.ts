// One import and one entry per widget. `npm run widget:new <name>` adds both.
import { Widget as TextWidget } from "./text/widget";
import { Widget as EmailWidget } from "./email/widget";
import { Widget as PasswordWidget } from "./password/widget";
import { Widget as PhoneWidget } from "./phone/widget";
import { Widget as TextareaWidget } from "./textarea/widget";
import { Widget as NumberWidget } from "./number/widget";
import { Widget as MoneyWidget } from "./money/widget";
import { Widget as SelectWidget } from "./select/widget";
import { Widget as RadioWidget } from "./radio/widget";
import { Widget as SwitchWidget } from "./switch/widget";
import { Widget as DateWidget } from "./date/widget";
import { Widget as DatetimeWidget } from "./datetime/widget";
import { Widget as HiddenWidget } from "./hidden/widget";
import { Widget as LineItemsWidget } from "./line-items/widget";
import type { WidgetComponent } from "./types";

export const builtinWidgets: Record<string, WidgetComponent> = {
  text: TextWidget,
  email: EmailWidget,
  password: PasswordWidget,
  phone: PhoneWidget,
  textarea: TextareaWidget,
  number: NumberWidget,
  money: MoneyWidget,
  select: SelectWidget,
  radio: RadioWidget,
  switch: SwitchWidget,
  date: DateWidget,
  datetime: DatetimeWidget,
  hidden: HiddenWidget,
  "line-items": LineItemsWidget,
};
