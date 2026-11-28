// One import and one array entry per widget. `npm run widget:new <name>` adds both.
import { meta as textMeta } from "./text/meta";
import { meta as emailMeta } from "./email/meta";
import { meta as passwordMeta } from "./password/meta";
import { meta as phoneMeta } from "./phone/meta";
import { meta as textareaMeta } from "./textarea/meta";
import { meta as numberMeta } from "./number/meta";
import { meta as moneyMeta } from "./money/meta";
import { meta as selectMeta } from "./select/meta";
import { meta as radioMeta } from "./radio/meta";
import { meta as switchMeta } from "./switch/meta";
import { meta as dateMeta } from "./date/meta";
import { meta as datetimeMeta } from "./datetime/meta";
import { meta as hiddenMeta } from "./hidden/meta";
import { meta as lineItemsMeta } from "./line-items/meta";
import { meta as multiSelectMeta } from "./multi-select/meta";
import { meta as checkboxGroupMeta } from "./checkbox-group/meta";
import { meta as tagsMeta } from "./tags/meta";
import { meta as transferListMeta } from "./transfer-list/meta";
import { meta as segmentedMeta } from "./segmented/meta";
import { meta as treeSelectMeta } from "./tree-select/meta";
import { meta as timeMeta } from "./time/meta";
import { meta as monthMeta } from "./month/meta";
import { meta as durationMeta } from "./duration/meta";
import { meta as jalaliDateMeta } from "./jalali-date/meta";
import { meta as percentMeta } from "./percent/meta";
import { meta as sliderMeta } from "./slider/meta";
import { meta as ratingMeta } from "./rating/meta";
import { meta as stepperMeta } from "./stepper/meta";
import { meta as maskedMeta } from "./masked/meta";
import { meta as otpMeta } from "./otp/meta";
import { meta as colorMeta } from "./color/meta";
import { meta as urlMeta } from "./url/meta";
import { meta as slugMeta } from "./slug/meta";
import { meta as repeaterMeta } from "./repeater/meta";
import { meta as keyValueMeta } from "./key-value/meta";
import { meta as lookupMeta } from "./lookup/meta";
import { meta as recordPickerMeta } from "./record-picker/meta";
import { meta as fileMeta } from "./file/meta";
import { meta as imageMeta } from "./image/meta";
import { meta as dateRangeMeta } from "./date-range/meta";
import { meta as groupMeta } from "./group/meta";
import type { WidgetMeta } from "./types";

/** Order matters only for ties in `match`: the earlier entry wins. */
export const widgetMetas: WidgetMeta[] = [
  textMeta,
  emailMeta,
  passwordMeta,
  phoneMeta,
  textareaMeta,
  numberMeta,
  moneyMeta,
  selectMeta,
  radioMeta,
  switchMeta,
  dateMeta,
  datetimeMeta,
  hiddenMeta,
  lineItemsMeta,
  multiSelectMeta,
  checkboxGroupMeta,
  tagsMeta,
  transferListMeta,
  segmentedMeta,
  treeSelectMeta,
  timeMeta,
  monthMeta,
  durationMeta,
  jalaliDateMeta,
  percentMeta,
  sliderMeta,
  ratingMeta,
  stepperMeta,
  maskedMeta,
  otpMeta,
  colorMeta,
  urlMeta,
  slugMeta,
  repeaterMeta,
  keyValueMeta,
  lookupMeta,
  recordPickerMeta,
  fileMeta,
  imageMeta,
  dateRangeMeta,
  groupMeta,
];

export const widgetMetaByName: Record<string, WidgetMeta> = Object.fromEntries(
  widgetMetas.map((meta) => [meta.name, meta]),
);

/**
 * The widgets of the first releases. A project cannot replace these: its own widget of the same
 * name is ignored, as it always was.
 */
const FIXED = new Set(["text", "email", "password", "phone", "textarea", "number", "money", "select", "radio", "switch", "date", "datetime", "hidden", "line-items"]);

export const isFixedWidget = (name: string): boolean => FIXED.has(name);

/**
 * The built-in metas a project sees, given the widget names it registers itself.
 *
 * Backward compatibility: a built-in added in a later release never takes over a name a project
 * already uses. The project's widget keeps drawing its fields, and the built-in stands aside
 * entirely: none of its metadata (empty value, transforms, checks) is applied to that name.
 */
export function metasFor(own: Iterable<string> = []): Record<string, WidgetMeta> {
  const taken = new Set(own);
  if (taken.size === 0) return widgetMetaByName;
  return Object.fromEntries(widgetMetas.filter((meta) => FIXED.has(meta.name) || !taken.has(meta.name)).map((meta) => [meta.name, meta]));
}
