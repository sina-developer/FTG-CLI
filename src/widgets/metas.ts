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
];

export const widgetMetaByName: Record<string, WidgetMeta> = Object.fromEntries(
  widgetMetas.map((meta) => [meta.name, meta]),
);
