import type { FieldDef, FieldView } from "../core/types";
import type { Option } from "../widgets/types";

/**
 * One field of an example: the field as a model has it, how the form shows it, and a value a
 * record could come with. Plain data, like the schemas it stands for.
 */
export type GalleryField = {
  name: string;
  label: string;
  /** The input type. Left out, it is the one the story is about. */
  widget?: string;
  field: FieldDef;
  /** More of the view: `options`, `columns`, `help`, `placeholder`, `span`. */
  view?: Partial<Omit<FieldView, "name" | "widget" | "label" | "dataSource" | "dependsOn" | "choices">>;
  /** Labels for the values of an enum, in the order they are shown. */
  choices?: { value: string; label: string }[];
  /** What a data source would load for this field. */
  options?: Option[];
  /** Choices that follow another field of the example: one list per value of that field. */
  optionsBy?: { field: string; lists: Record<string, Option[]> };
  /**
   * The value as the API returns it. For a field paired with a reference (`supplierId` with
   * `supplier`), the reference itself: `{ id, name }`, or a list of them.
   */
  sample?: unknown;
};

/** One example of an input type. A type can have several, each showing one way to set it up. */
export type GalleryStory = {
  /** Unique: the widget name, plus `/variant` for a second example of the same widget. */
  id: string;
  widget: string;
  /** What this example shows, when the widget has more than one. */
  title?: string;
  /** What to try or notice. */
  note?: string;
  fields: GalleryField[];
};

export type GalleryGroup = { id: string; title: string };

export const galleryGroups: GalleryGroup[] = [
  { id: "text", title: "Text" },
  { id: "number", title: "Numbers" },
  { id: "choice", title: "One choice" },
  { id: "choices", title: "Several choices" },
  { id: "date", title: "Dates and time" },
  { id: "structured", title: "Lists, maps and objects" },
  { id: "files", title: "Files" },
  { id: "other", title: "Other" },
];

/** Where each built-in sits on the page, and when a newly generated form gets it. */
export const galleryWidgets: Record<string, { group: string; picked: string }> = {
  text: { group: "text", picked: "Picked for any text field without a better match." },
  textarea: { group: "text", picked: "Picked for text longer than 255 characters." },
  email: { group: "text", picked: "Picked for the format `email`." },
  password: { group: "text", picked: "Picked for the format `password`." },
  phone: { group: "text", picked: "Picked for the format `phone` and for fields named like a phone number." },
  url: { group: "text", picked: "Picked for the formats `uri` and `url`." },
  slug: { group: "text", picked: "Picked for a field named `slug` or ending in `Slug`." },
  masked: { group: "text", picked: "By name: set `widget: \"masked\"` and give it `options.mask`." },
  otp: { group: "text", picked: "Picked for a short field named like a one-time code (`otp`, `verificationCode`)." },
  color: { group: "text", picked: "Picked for the format `color` and for 7-character fields named `color`." },

  number: { group: "number", picked: "Picked for integers and decimals." },
  money: { group: "number", picked: "Picked for a field marked `x-money` in the spec." },
  percent: { group: "number", picked: "Picked for a number whose name ends in `percent` or `pct`." },
  slider: { group: "number", picked: "By name: set `widget: \"slider\"` on a number with a lowest and a highest value." },
  stepper: { group: "number", picked: "By name: set `widget: \"stepper\"` on a small count." },
  rating: { group: "number", picked: "Picked for a whole number named `rating` or `stars` with a highest value up to 10." },

  select: { group: "choice", picked: "Picked for an enum with more than five values and for a field paired with a reference (`supplierId` with `supplier`)." },
  radio: { group: "choice", picked: "Picked for an enum with up to five values." },
  segmented: { group: "choice", picked: "By name: set `widget: \"segmented\"` on an enum with two to four short values." },
  "tree-select": { group: "choice", picked: "By name: set `widget: \"tree-select\"` on a field whose data source returns a `parent` per option." },
  switch: { group: "choice", picked: "Picked for booleans." },
  lookup: { group: "choice", picked: "Picked for a field paired with a reference whose list endpoint is paged and has a search parameter." },
  "record-picker": { group: "choice", picked: "By name: set `widget: \"record-picker\"` on a field that points at another record." },

  "checkbox-group": { group: "choices", picked: "Picked for a list of an enum with up to five values." },
  "multi-select": { group: "choices", picked: "Picked for a list of an enum with more values, and for a list of IDs paired with a list of references (`roleIds` with `roles`)." },
  tags: { group: "choices", picked: "Picked for a list of text or numbers." },
  "transfer-list": { group: "choices", picked: "By name: set `widget: \"transfer-list\"` on a list of choices." },

  date: { group: "date", picked: "Picked for the format `date`." },
  "jalali-date": { group: "date", picked: "By name, or for every date field with `defaultWidgets: { date: \"jalali-date\" }` in ftg.config.ts." },
  datetime: { group: "date", picked: "Picked for the format `date-time`." },
  time: { group: "date", picked: "Picked for the formats `time` and `partial-time`." },
  month: { group: "date", picked: "Picked for the formats `month` and `year-month`." },
  "date-range": { group: "date", picked: "By name: set `widget: \"date-range\"` on the first day, name the last day in `options.end`, and give that field a `hidden` view." },
  duration: { group: "date", picked: "Picked for the format `duration`, and for a number named like one (`durationMinutes`)." },

  "line-items": { group: "structured", picked: "Picked for a list of objects." },
  repeater: { group: "structured", picked: "By name: set `widget: \"repeater\"` on a list of objects." },
  "key-value": { group: "structured", picked: "Picked for an object with free keys (`additionalProperties` in the spec)." },
  group: { group: "structured", picked: "Picked for an object with fields of its own." },

  file: { group: "files", picked: "Picked for the format `binary`. On any other field: by name, with an uploader in `options.upload`." },
  image: { group: "files", picked: "Picked for a `binary` field named like a picture (`avatar`, `logo`, `coverImage`)." },

  hidden: { group: "other", picked: "Picked for server-owned values that must be sent back, such as `version`." },
};

const one = (widget: string, field: GalleryField, more: { variant?: string; title?: string; note?: string } = {}): GalleryStory => ({
  id: more.variant ? `${widget}/${more.variant}` : widget,
  widget,
  ...(more.title ? { title: more.title } : {}),
  ...(more.note ? { note: more.note } : {}),
  fields: [field],
});

const text = (more: Partial<FieldDef> = {}): FieldDef => ({ type: "string", required: false, ...more });
const whole = (more: Partial<FieldDef> = {}): FieldDef => ({ type: "integer", required: false, ...more });
const decimal = (more: Partial<FieldDef> = {}): FieldDef => ({ type: "number", required: false, ...more });
const oneOf = (values: string[], more: Partial<FieldDef> = {}): FieldDef => ({ type: "enum", required: false, values, ...more });
const listOf = (items: FieldDef, more: Partial<FieldDef> = {}): FieldDef => ({ type: "array", required: false, items, ...more });

const labelled = (pairs: Record<string, string>) => Object.entries(pairs).map(([value, label]) => ({ value, label }));

const people: Option[] = [
  { value: "1", label: "Sara Ahmadi" },
  { value: "2", label: "Omid Karimi" },
  { value: "3", label: "Lena Vogel" },
  { value: "4", label: "Jonas Weber" },
  { value: "5", label: "Mina Rahimi" },
];

const categories: Option[] = [
  { value: "tech", label: "Technology" },
  { value: "front", label: "Front end", parent: "tech" },
  { value: "systems", label: "Design systems", parent: "front" },
  { value: "back", label: "Back end", parent: "tech" },
  { value: "business", label: "Business" },
  { value: "finance", label: "Finance", parent: "business" },
  { value: "sales", label: "Sales", parent: "business" },
];

const customers: Option[] = [
  { value: "c-1", label: "Sara Ahmadi", description: "sara@example.com" },
  { value: "c-2", label: "Omid Karimi", description: "omid@example.com" },
  { value: "c-3", label: "Lena Vogel", description: "lena@example.com" },
  { value: "c-4", label: "Jonas Weber", description: "jonas@example.com" },
  { value: "c-5", label: "Sara Ahmadi", description: "s.ahmadi@example.org" },
  { value: "c-6", label: "Mina Rahimi", description: "mina@example.com" },
];

const contactFields: Record<string, FieldDef> = {
  name: text({ required: true, maxLength: 80 }),
  email: text({ format: "email" }),
  phone: text({ format: "phone" }),
  primary: { type: "boolean", required: false },
};

/** The examples of the built-in input types, in the order the page shows them. */
export const galleryStories: GalleryStory[] = [
  // Text
  one("text", { name: "fullName", label: "Full name", field: text({ required: true, maxLength: 80 }), sample: "Sara Ahmadi" }, { note: "Spaces at both ends are dropped when it is sent. Clear it and leave the field to see the required message." }),
  one("textarea", { name: "notes", label: "Notes", field: text({ maxLength: 2000 }), sample: "Call before delivery.\nThe gate code changes on Fridays." }),
  one("email", { name: "email", label: "Email", field: text({ required: true, format: "email" }), sample: "sara@example.com" }, { note: "Type something that is not an address and leave the field." }),
  one("password", { name: "password", label: "Password", field: text({ required: true, format: "password", minLength: 8, writeOnly: true }) }),
  one("phone", { name: "phone", label: "Phone", field: text({ format: "phone", nullable: true }), sample: "+989121234567" }, { note: "Persian and Arabic digits are sent as 0-9. Cleared, it sends null because the field allows it." }),
  one("url", { name: "website", label: "Website", field: text({ format: "uri" }), sample: "https://example.com/workshops" }),
  one("slug", { name: "slug", label: "Slug", field: text({ pattern: "^[a-z0-9-]+$", maxLength: 60 }), sample: "my-first-post" }, { note: "Type \"My First Post\": it is lower-cased and dashed as you go." }),
  one("masked", { name: "accessCode", label: "Access code", field: text({ required: true, maxLength: 8 }), view: { options: { mask: "AAAA-####" } }, sample: "ABCD1234" }, { title: "Four letters, four digits", note: "The dash is part of the pattern, not of the value: it is not sent." }),
  one("masked", { name: "cardNumber", label: "Card number", field: text({ maxLength: 19 }), view: { options: { mask: "#### #### #### ####", send: "masked" } }, sample: "6037 9912 3456 7890" }, { variant: "sent-as-shown", title: "Sent as shown", note: "With `send: \"masked\"` the spaces travel with the digits." }),
  one("otp", { name: "verificationCode", label: "Verification code", field: text({ required: true, maxLength: 6 }), sample: "" }, { note: "Paste 123456 into the first box." }),
  one("otp", { name: "inviteCode", label: "Invite code", field: text({ maxLength: 4 }), view: { options: { kind: "any" } }, sample: "K7QX" }, { variant: "letters", title: "Letters too", note: "`kind: \"any\"` lets letters in; the field's maximum length gives the number of boxes." }),
  one("color", { name: "color", label: "Colour", field: text({ format: "color", maxLength: 7 }), sample: "#2563eb" }),

  // Numbers
  one("number", { name: "quantity", label: "Quantity", field: whole({ required: true, minimum: 1, maximum: 1000 }), sample: 12 }, { note: "Type 0 or 5000 and leave the field: the limits of the model answer." }),
  one("number", { name: "weight", label: "Weight (kg)", field: decimal({ minimum: 0 }), sample: 2.5 }, { variant: "decimal", title: "A decimal" }),
  one("money", { name: "price", label: "Price", field: whole({ required: true, minimum: 0, money: { unit: "minor", currency: "USD", exponent: 2 } }), sample: 129900 }, { title: "Kept in cents", note: "The API keeps cents: 1299 is typed, 129900 is sent." }),
  one("money", { name: "budget", label: "Budget", field: decimal({ minimum: 0, money: { unit: "major", currency: "EUR", exponent: 2 } }), sample: 4500 }, { variant: "major", title: "Kept as typed" }),
  one("percent", { name: "discountPercent", label: "Discount", field: decimal({ minimum: 0, maximum: 100 }), sample: 15 }),
  one("percent", { name: "depositPercent", label: "Deposit", field: decimal({ minimum: 0, maximum: 1 }), sample: 0.25 }, { variant: "fraction", title: "Kept as a fraction", note: "The field allows nothing above 1, so 25 is typed and 0.25 is sent." }),
  one("slider", { name: "volume", label: "Volume", field: whole({ minimum: 0, maximum: 100 }), sample: 40 }),
  one("slider", { name: "satisfaction", label: "Satisfaction", field: decimal(), view: { options: { min: 0, max: 5, step: 0.5 } }, sample: 3.5 }, { variant: "options", title: "Limits from the view", note: "A field without limits of its own takes `min`, `max` and `step` from `options`." }),
  one("stepper", { name: "guests", label: "Guests", field: whole({ required: true, minimum: 1, maximum: 10 }), sample: 2 }),
  one("stepper", { name: "copies", label: "Copies", field: whole({ minimum: 0, maximum: 100 }), view: { options: { step: 5 } }, sample: 10 }, { variant: "step", title: "In steps of five" }),
  one("rating", { name: "rating", label: "Rating", field: whole({ minimum: 1, maximum: 5 }), sample: 4 }, { note: "Choosing the same star again clears it." }),
  one("rating", { name: "score", label: "Score", field: whole({ minimum: 1, maximum: 10 }), sample: 7 }, { variant: "ten", title: "Out of ten" }),

  // One choice
  one("select", { name: "currency", label: "Currency", field: oneOf(["USD", "EUR", "GBP", "IRR", "AED", "TRY"], { required: true }), choices: labelled({ USD: "US dollar", EUR: "Euro", GBP: "Pound sterling", IRR: "Iranian rial", AED: "UAE dirham", TRY: "Turkish lira" }), sample: "EUR" }, { title: "The values of an enum" }),
  one(
    "select",
    {
      name: "supplierId",
      label: "Supplier",
      field: text({ required: true, relation: { readField: "supplier", idKey: "id", labelKey: "name" } }),
      options: [
        { value: "s-1", label: "Northwind Traders" },
        { value: "s-2", label: "Pars Steel" },
        { value: "s-3", label: "Alpine Tools" },
      ],
      sample: { id: "s-2", name: "Pars Steel" },
    },
    { variant: "data-source", title: "Loaded from a data source", note: "The record holds `supplier: { id, name }`; the form keeps and sends only `supplierId`." },
  ),
  {
    id: "select/depends",
    widget: "select",
    title: "Following another field",
    note: "Pick a city, then change the country: the city is let go, because the new list does not offer it.",
    fields: [
      { name: "countryId", label: "Country", field: text({ required: true }), options: [{ value: "ir", label: "Iran" }, { value: "de", label: "Germany" }], sample: "ir" },
      {
        name: "cityId",
        label: "City",
        field: text({ required: true }),
        optionsBy: {
          field: "countryId",
          lists: {
            ir: [{ value: "thr", label: "Tehran" }, { value: "syz", label: "Shiraz" }, { value: "ifn", label: "Isfahan" }],
            de: [{ value: "ber", label: "Berlin" }, { value: "muc", label: "Munich" }],
          },
        },
        sample: "syz",
      },
    ],
  },
  one("radio", { name: "priority", label: "Priority", field: oneOf(["low", "normal", "high"], { required: true }), choices: labelled({ low: "Low", normal: "Normal", high: "High" }), sample: "normal" }),
  one("segmented", { name: "level", label: "Level", field: oneOf(["beginner", "intermediate", "advanced"]), choices: labelled({ beginner: "Beginner", intermediate: "Intermediate", advanced: "Advanced" }), sample: "intermediate" }),
  one("tree-select", { name: "categoryId", label: "Category", field: text({ required: true }), options: categories, sample: "systems" }, { note: "The chosen item shows its full path." }),
  one("tree-select", { name: "accountId", label: "Ledger account", field: text(), view: { options: { leavesOnly: true } }, options: categories, sample: "finance" }, { variant: "leaves", title: "Only the last level can be chosen", note: "With `leavesOnly`, an item that has others under it is a heading." }),
  one("switch", { name: "active", label: "Active", field: { type: "boolean", required: true }, sample: true }),

  one(
    "lookup",
    { name: "customerId", label: "Customer", field: text({ required: true, relation: { readField: "customer", idKey: "id", labelKey: "name", lookup: true } }), options: customers, sample: { id: "c-3", name: "Lena Vogel" } },
    { note: "Type a few letters: the list is what the API answers for them. Here the examples' own list is narrowed; a generated form asks the list endpoint through its search parameter." },
  ),
  one(
    "record-picker",
    { name: "accountManagerId", label: "Account manager", field: text({ relation: { readField: "accountManager", idKey: "id", labelKey: "name" } }), options: customers, sample: { id: "c-1", name: "Sara Ahmadi" } },
    { note: "The button opens a dialog with a search box. A second line per record tells two of the same name apart." },
  ),

  // Several choices
  one("checkbox-group", { name: "channels", label: "Channels", field: listOf(oneOf(["email", "sms", "push"]), { minItems: 1 }), choices: labelled({ email: "Email", sms: "Text message", push: "App notification" }), sample: ["email", "push"] }, { note: "Untick both: the model asks for at least one." }),
  one("multi-select", { name: "topics", label: "Topics", field: listOf(oneOf(["design", "engineering", "product", "marketing", "sales", "finance", "operations"])), choices: labelled({ design: "Design", engineering: "Engineering", product: "Product", marketing: "Marketing", sales: "Sales", finance: "Finance", operations: "Operations" }), sample: ["design", "product"] }, { title: "The values of an enum" }),
  one(
    "multi-select",
    {
      name: "roleIds",
      label: "Roles",
      field: listOf(whole(), { relation: { readField: "roles", idKey: "id", labelKey: "name", many: true } }),
      options: [{ value: "1", label: "Administrator" }, { value: "2", label: "Accountant" }, { value: "3", label: "Sales" }, { value: "4", label: "Read only" }],
      sample: [{ id: 1, name: "Administrator" }, { id: 3, name: "Sales" }],
    },
    { variant: "ids", title: "A list of IDs", note: "The record holds `roles: [{ id, name }]`; the form sends `roleIds`, as numbers because the model says so." },
  ),
  one("tags", { name: "keywords", label: "Keywords", field: listOf(text({ maxLength: 30 }), { maxItems: 8 }), sample: ["react", "forms"] }, { note: "Enter or a comma adds one. Backspace in the empty box takes the last one back." }),
  one("transfer-list", { name: "speakerIds", label: "Speakers", field: listOf(whole(), { relation: { readField: "speakers", idKey: "id", labelKey: "name", many: true } }), options: people, sample: [{ id: 2, name: "Omid Karimi" }, { id: 4, name: "Jonas Weber" }] }),

  // Dates and time
  one("date", { name: "birthDate", label: "Birth date", field: { type: "date", required: false }, sample: "1990-05-17" }),
  one("jalali-date", { name: "eventDate", label: "Event date", field: { type: "date", required: true }, sample: "2027-01-05" }, { note: "Type 1405/10/15 or open the calendar. A Gregorian day is sent, the same as the date input." }),
  one("datetime", { name: "publishAt", label: "Publish at", field: { type: "datetime", required: false }, sample: "2026-11-28T09:30:00.000Z" }, { note: "Typed in your local time, sent as UTC." }),
  one("time", { name: "startTime", label: "Start time", field: text({ format: "time" }), sample: "09:30" }),
  one("month", { name: "billingMonth", label: "Billing month", field: text({ format: "month" }), sample: "2026-11" }),
  {
    id: "date-range",
    widget: "date-range",
    note: "One control, two fields: both days are sent, each under its own name. The last day cannot be before the first.",
    fields: [
      { name: "startDate", label: "Stay", field: { type: "date", required: true }, view: { options: { end: "endDate" } }, sample: "2026-12-01" },
      { name: "endDate", label: "End date", widget: "hidden", field: { type: "date", required: true }, sample: "2026-12-05" },
    ],
  },
  one("duration", { name: "leadTime", label: "Lead time", field: text({ format: "duration" }), sample: "PT1H30M" }, { title: "Kept as text", note: "A text field keeps an ISO 8601 duration." }),
  one("duration", { name: "durationMinutes", label: "Duration", field: whole({ minimum: 0 }), view: { options: { unit: "minutes" } }, sample: 90 }, { variant: "minutes", title: "Kept as minutes", note: "A number field keeps a count of `options.unit`: minutes, seconds or hours." }),

  // Lists and maps
  one(
    "line-items",
    {
      name: "lines",
      label: "Lines",
      field: listOf(
        {
          type: "object",
          required: true,
          fields: {
            description: text({ required: true, maxLength: 120 }),
            quantity: whole({ required: true, minimum: 1 }),
            unitPrice: decimal({ required: true, minimum: 0, money: { unit: "major", currency: "USD", exponent: 2 } }),
          },
        },
        { required: true, minItems: 1 },
      ),
      view: {
        columns: [
          { name: "description", widget: "text", label: { key: "gallery.lines.description", default: "Description" } },
          { name: "quantity", widget: "number", label: { key: "gallery.lines.quantity", default: "Quantity" }, width: 110 },
          { name: "unitPrice", widget: "money", label: { key: "gallery.lines.unitPrice", default: "Unit price" }, width: 160 },
          { name: "lineTotal", widget: "number", label: { key: "gallery.lines.lineTotal", default: "Total" }, width: 120, compute: { kind: "product", of: ["quantity", "unitPrice"] }, aggregate: "sum" },
        ],
      },
      sample: [
        { description: "Design review", quantity: 2, unitPrice: 450 },
        { description: "Workshop seat", quantity: 5, unitPrice: 120 },
      ],
    },
    { note: "The Total column is worked out on the page. It is not a field of a line, so it is shown and not sent." },
  ),
  one(
    "repeater",
    {
      name: "contacts",
      label: "Contacts",
      field: listOf({ type: "object", required: true, fields: contactFields }),
      view: {
        columns: [
          { name: "name", widget: "text", label: { key: "gallery.contacts.name", default: "Name" } },
          { name: "email", widget: "email", label: { key: "gallery.contacts.email", default: "Email" } },
          { name: "phone", widget: "phone", label: { key: "gallery.contacts.phone", default: "Phone" } },
          { name: "primary", widget: "switch", label: { key: "gallery.contacts.primary", default: "Main contact" } },
        ],
      },
      sample: [{ name: "Sara Ahmadi", email: "sara@example.com", phone: "+989121234567", primary: true }],
    },
    { note: "The same data as line-items, drawn as a card per item." },
  ),
  one("key-value", { name: "labels", label: "Labels", field: { type: "object", required: false, additional: text() }, sample: { team: "platform", tier: "gold" } }),

  one(
    "group",
    {
      name: "address",
      label: "Address",
      field: { type: "object", required: true, fields: { street: text({ required: true, maxLength: 120 }), city: text({ required: true, maxLength: 60 }), postalCode: text({ maxLength: 10 }), country: oneOf(["IR", "DE", "TR"], { required: true }) } },
      view: {
        columns: [
          { name: "street", widget: "text", label: { key: "gallery.address.street", default: "Street" }, span: 2 },
          { name: "city", widget: "text", label: { key: "gallery.address.city", default: "City" } },
          { name: "postalCode", widget: "text", label: { key: "gallery.address.postalCode", default: "Postal code" } },
          { name: "country", widget: "radio", label: { key: "gallery.address.country", default: "Country" }, choices: [{ value: "IR", label: { key: "gallery.address.country.IR", default: "Iran" } }, { value: "DE", label: { key: "gallery.address.country.DE", default: "Germany" } }, { value: "TR", label: { key: "gallery.address.country.TR", default: "Türkiye" } }] },
        ],
      },
      sample: { street: "12 Valiasr St", city: "Tehran", postalCode: "1516", country: "IR" },
    },
    { note: "Clear the city: the message appears under that field, not under the whole address." },
  ),

  // Files
  one("file", { name: "contract", label: "Contract", field: text({ required: true, format: "binary" }), view: { options: { accept: ".pdf,.docx", maxSize: 5 * 1024 * 1024 } } }, { title: "Sent with the form", note: "The field is a file in the API (`format: binary`), so the form is sent as form data with the file in it." }),
  one("file", { name: "attachmentUrl", label: "Attachment", field: text({ format: "uri" }), view: { options: { upload: "files" } }, sample: "https://files.example.com/report-2026.pdf" }, { variant: "uploaded", title: "Uploaded first", note: "The field is a web address, so the file goes through the uploader named in `options.upload` as soon as it is chosen, and the address it gives back is what the form sends." }),
  one("image", { name: "avatar", label: "Avatar", field: text({ format: "binary" }), view: { options: { maxSize: 2 * 1024 * 1024 } } }),
  one("file", { name: "attachments", label: "Attachments", field: listOf(text({ format: "binary" }), { maxItems: 3 }) }, { variant: "several", title: "Several files", note: "A list in the API takes several files; the model's limit of three is kept." }),

  // Other
  one("hidden", { name: "version", label: "Version", field: whole({ required: true }), sample: 3 }, { note: "Nothing is drawn. The value the record came with is sent back." }),
];
