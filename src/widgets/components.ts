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
import { Widget as MultiSelectWidget } from "./multi-select/widget";
import { Widget as CheckboxGroupWidget } from "./checkbox-group/widget";
import { Widget as TagsWidget } from "./tags/widget";
import { Widget as TransferListWidget } from "./transfer-list/widget";
import { Widget as SegmentedWidget } from "./segmented/widget";
import { Widget as TreeSelectWidget } from "./tree-select/widget";
import { Widget as TimeWidget } from "./time/widget";
import { Widget as MonthWidget } from "./month/widget";
import { Widget as DurationWidget } from "./duration/widget";
import { Widget as JalaliDateWidget } from "./jalali-date/widget";
import { Widget as PercentWidget } from "./percent/widget";
import { Widget as SliderWidget } from "./slider/widget";
import { Widget as RatingWidget } from "./rating/widget";
import { Widget as StepperWidget } from "./stepper/widget";
import { Widget as MaskedWidget } from "./masked/widget";
import { Widget as OtpWidget } from "./otp/widget";
import { Widget as ColorWidget } from "./color/widget";
import { Widget as UrlWidget } from "./url/widget";
import { Widget as SlugWidget } from "./slug/widget";
import { Widget as RepeaterWidget } from "./repeater/widget";
import { Widget as KeyValueWidget } from "./key-value/widget";
import { Widget as LookupWidget } from "./lookup/widget";
import { Widget as RecordPickerWidget } from "./record-picker/widget";
import { Widget as FileWidget } from "./file/widget";
import { Widget as ImageWidget } from "./image/widget";
import { Widget as DateRangeWidget } from "./date-range/widget";
import { Widget as GroupWidget } from "./group/widget";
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
  "multi-select": MultiSelectWidget,
  "checkbox-group": CheckboxGroupWidget,
  tags: TagsWidget,
  "transfer-list": TransferListWidget,
  segmented: SegmentedWidget,
  "tree-select": TreeSelectWidget,
  time: TimeWidget,
  month: MonthWidget,
  duration: DurationWidget,
  "jalali-date": JalaliDateWidget,
  percent: PercentWidget,
  slider: SliderWidget,
  rating: RatingWidget,
  stepper: StepperWidget,
  masked: MaskedWidget,
  otp: OtpWidget,
  color: ColorWidget,
  url: UrlWidget,
  slug: SlugWidget,
  repeater: RepeaterWidget,
  "key-value": KeyValueWidget,
  lookup: LookupWidget,
  "record-picker": RecordPickerWidget,
  file: FileWidget,
  image: ImageWidget,
  "date-range": DateRangeWidget,
  group: GroupWidget,
};
