/** A translatable string: looked up by key, falling back to `default`. */
export type Message = { key: string; default: string };

export type FieldType =
  | "string"
  | "integer"
  | "number"
  | "boolean"
  | "date"
  | "datetime"
  | "enum"
  | "object"
  | "array";

/**
 * One field of a Model shape. Plain data: no labels, no layout, no functions.
 * New optional keys may be added in minor versions; existing keys keep their meaning.
 */
export type FieldDef = {
  type: FieldType;
  required: boolean;
  nullable?: boolean;
  /** Server-owned (id, createdAt, version). Never typed by the user. */
  readOnly?: boolean;
  writeOnly?: boolean;
  /** OpenAPI format that did not become its own type: email, uuid, uri, password, binary, int64… */
  format?: string;
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  minimum?: number;
  maximum?: number;
  minItems?: number;
  maxItems?: number;
  /** Enum values, for `type: "enum"`. */
  values?: string[];
  /** Name of the enum schema in the spec, when it has one. */
  enumName?: string;
  /** Money hint (`x-money`). `exponent` is the number of minor-unit digits. */
  money?: { unit: "minor" | "major"; currency?: string; currencyField?: string; exponent: number };
  /** Set on `<name>Id` write fields paired with a `<name>` reference in the read shape. */
  relation?: {
    readField: string;
    idKey: string;
    labelKey?: string;
    schema?: string;
    /** A list of IDs (`roleIds`) paired with a list of references (`roles`) in the read shape. */
    many?: boolean;
    /** operationId of the list endpoint these records come from, when the spec names it (`x-options-from`) because the field is not named after them. */
    list?: string;
    /** The list of these records is paged and can be searched: the field gets a box that searches, not a dropdown of one page. */
    lookup?: boolean;
  };
  /**
   * What a file field accepts (`x-file`): kinds as media types or extensions, and the largest size
   * in bytes. On a field that is not `binary` it also says the field holds a file's ID or address,
   * sent first through an uploader.
   */
  file?: { accept?: string[]; maxBytes?: number };
  /** Fields of an object. */
  fields?: Record<string, FieldDef>;
  /** For an object with free keys (a map, `additionalProperties` in the spec): what each value is. */
  additional?: FieldDef;
  /** Element of an array. */
  items?: FieldDef;
  example?: unknown;
  /** "low" when inferred from a sample instead of a spec. */
  confidence?: "high" | "low";
};

export type Shape = { schema?: string; fields: Record<string, FieldDef> };

/** A declarative, serializable transform step. `kind` names an entry of the transforms registry. */
export type TransformStep = { kind: string; field: string; [param: string]: unknown };

export type OperationKind = "create" | "update" | "patch";

/**
 * The API side of one form: which endpoint it calls, what the request body looks like and how
 * form values map to and from it. Lives in the feature's `api/` folder, apart from the Model.
 */
export type OperationDef = {
  format: number;
  /** operationId in the spec. */
  id: string;
  /** Named API (backend) from ftg.config.ts. */
  api: string;
  /** The entity this operation belongs to. */
  entity: string;
  kind: OperationKind;
  method: "POST" | "PUT" | "PATCH";
  path: string;
  /** Request body: the write shape. */
  write: Shape;
  /** Response body schema name, if any. */
  response?: string;
  /** The GET that prefills an edit form. */
  readOperation?: { operationId: string; path: string };
  /** read → form (prefill). */
  toForm: TransformStep[];
  /** form → write (submit). */
  toWrite: TransformStep[];
  /** Statuses whose body is the API's validation error shape. */
  validationErrorStatus?: number[];
  /**
   * How the request body travels. `multipart`: as form data, for an endpoint that takes files with
   * its fields (`multipart/form-data` in the spec); the API client gets a `FormData`. Default: JSON.
   */
  encoding?: "json" | "multipart";
  /**
   * Only the fields the user changed are sent, and a field that is absent means "leave it as it
   * is". Set for PATCH endpoints. Without it the whole request body is sent every time.
   */
  partial?: boolean;
  /** With `partial`: fields that are sent even when unchanged, such as the version a record was read with. */
  alwaysSend?: string[];
  /**
   * For an endpoint that takes the whole record (PUT): the API keeps the stored value of a field
   * that is missing from the request. Say so here when fields of the entity are limited by
   * permissions, so `ftg validate` knows a limited field is not wiped when it is left out.
   */
  ignoresUnauthorizedFields?: boolean;
};

/**
 * The schema of one entity and nothing else: its fields as the API returns them (the read
 * shape). No endpoints, no request bodies, no labels, no layout.
 */
export type ModelDef = {
  format: number;
  entity: string;
  /** Name of the schema in the spec, when it has one. */
  schema?: string;
  fields: Record<string, FieldDef>;
};

/** Hand overrides applied on top of a generated model by `extendModel`. Per field: only the keys you name change. */
export type ModelOverrides = { fields?: Record<string, Partial<FieldDef>> };

/** Hand overrides applied on top of a generated operation by `extendOperation`. */
export type OperationOverrides = {
  /** Per write field: only the keys you name change. */
  fields?: Record<string, Partial<FieldDef>>;
  toForm?: TransformStep[];
  toWrite?: TransformStep[];
  /** Send only what changed (see `OperationDef.partial`). For a PUT endpoint that accepts part of a record, or to switch it off for a PATCH that does not. */
  partial?: boolean;
  alwaysSend?: string[];
  ignoresUnauthorizedFields?: boolean;
};

export type Condition =
  | { field: string; op: "eq" | "neq" | "gt" | "lt"; value: unknown }
  | { field: string; op: "in"; value: unknown[] }
  | { field: string; op: "empty" | "notEmpty" }
  | { and: Condition[] }
  | { or: Condition[] };

export type Rule = {
  field: string;
  visibleWhen?: Condition;
  disabledWhen?: Condition;
  requiredWhen?: Condition;
};

/** How one field is shown. `widget` names an entry of the widget registry. */
export type FieldView = {
  name: string;
  widget: string;
  label: Message;
  placeholder?: Message;
  help?: Message;
  /** Grid columns this field takes. */
  span?: number;
  /** Named option loader from the data sources registry. */
  dataSource?: string;
  /** Reload the data source when these fields change. */
  dependsOn?: string[];
  /** Fixed choices (enum values) with translatable labels. */
  choices?: { value: string; label: Message }[];
  /** Free-form, widget-specific options. Plain data only. */
  options?: Record<string, unknown>;
  /** For a `line-items` field: one column per field of a line, in display order. */
  columns?: LineColumnView[];
};

/**
 * One column of a line-items grid. It is a field view of one field of a line, plus what only a
 * grid has: a width, a total under the column, and a value worked out from other columns.
 */
export type LineColumnView = FieldView & {
  /** Width in pixels. */
  width?: number;
  /** Shown in the totals row under the lines. */
  aggregate?: "sum" | "avg" | "min" | "max" | "count";
  /**
   * Rules for this column on each line, read from the other fields of the same line: shown only
   * when, disabled when, required when. A cell that is not shown is neither checked nor sent.
   */
  visibleWhen?: Condition;
  disabledWhen?: Condition;
  requiredWhen?: Condition;
  /**
   * A value worked out from other columns of the same line, shown read-only: their product
   * (quantity × price) or their sum. When the column is also a field of the line it is sent with
   * the line; otherwise it is only shown.
   */
  compute?: { kind: "product" | "sum"; of: string[] };
};

export type SectionView = {
  id: string;
  title?: Message;
  description?: Message;
  fields: FieldView[];
};

export type LayoutType = "grid" | "tabs" | "wizard";

export type FormDef = {
  format: number;
  /** Stable ID, `<entity>.<kind>`. */
  id: string;
  /** The entity schema this form is about. */
  model: ModelDef;
  /** The endpoint this form submits to. */
  operation: OperationDef;
  layout: { type: LayoutType; columns: number; preset?: string };
  sections: SectionView[];
  rules?: Rule[];
  submit: { label: Message };
  /** Set by `fromTemplate`: the template this form is arranged by, and the version it was written for. */
  template?: { name: string; version: number };
};

/**
 * A list endpoint read as the choices of a dropdown: which request to make, where the rows are
 * in its answer, and which keys of a row are the value and the label. Generated from the spec
 * for every field and filter that points at another record, when the spec has a list of those
 * records. Lives in the entity's `api/` folder; the provider turns it into a data source.
 */
export type OptionsDef = {
  format: number;
  /** The data source name forms and filters use: `category.options`. */
  name: string;
  /** Named API (backend) from ftg.config.ts. */
  api: string;
  /** The entity the choices are records of. */
  entity: string;
  /** operationId of the list endpoint in the spec. */
  operation: string;
  path: string;
  /** Query parameters sent with the request, such as a page size. */
  query?: Record<string, string | number>;
  /** Dot path to the rows; "" when the response is the array itself. */
  itemsPath: string;
  /** Key of a row that is the value of a choice (its ID). */
  value: string;
  /** Key of a row that is shown. */
  label: string;
  /** Key of a row shown as a second, smaller line where there is room for one (an email under a name). */
  description?: string;
  /** The query parameter that searches the list, when it has one. A lookup sends what is typed through it. */
  search?: { param: string };
};

/** How a backend reports validation errors. Plain data, one per named API. */
export type ValidationErrorConvention = {
  status: number[];
  /** Dot path to the list of field errors in the response body. */
  errorsPath: string;
  /** Key holding the field path inside each entry. */
  fieldKey: string;
  messageKey: string;
  codeKey?: string;
  /** Dot path to the form-level message. */
  messagePath?: string;
};

export type Conventions = {
  preset: string;
  validationErrors: ValidationErrorConvention;
};

export type FtgConfig = {
  /** Folder for domain-neutral wiring only (UI kit injection, API conventions, registry), relative to the project root. */
  root: string;
  /**
   * Where domain code goes, so generated files live with the feature and entity that own them.
   * `{feature}` and `{entity}` are kebab-case names. Inside a feature ftg writes `model/` (the form
   * schema), `ui/` (a thin component) and `index.ts`; inside an entity it writes `model/`.
   */
  paths: { feature: string; entity: string };
  /**
   * How files in a folder outside the app are imported, for a monorepo that keeps its entities in
   * a shared package: the folder (relative to the project root) and the name it is imported by.
   * `{ "../../packages/domain/src": "@acme/domain" }` with `paths.entity: "../../packages/domain/src/entities/{entity}"`
   * makes a form import its model from `@acme/domain/entities/user/model/user.model`.
   */
  imports?: Record<string, string>;
  /**
   * Where generated forms and tables import their entity model from: "file" (default), the model file
   * (`entities/user/model/user.model`); "entry", the entity's public entry (`entities/user`), for projects whose
   * lint allows imports of a unit only through its index.ts. The entry exports the model.
   */
  entityImports?: "file" | "entry";
  /**
   * How generated files import the project's own files: "relative" (default, `../model/x.form`) or "alias", the
   * tsconfig path alias (`@/features/x/model/x.form`), with package imports first and a blank line before the
   * project's own. For projects whose lint forbids relative imports. "alias" needs a `paths` alias in tsconfig.json.
   */
  importStyle?: "relative" | "alias";
  /** Message catalogs folder, relative to the project root. */
  messages: string;
  locales: string[];
  defaultLocale: string;
  /** Named APIs (backends). `spec` is the last spec used, relative to the project root. */
  apis: Record<string, { spec?: string; conventions: string }>;
  defaultApi: string;
  /** Import path of the UI kit's components, as used inside the project (shadcn: "@/components/ui"). */
  ui: { kit: "shadcn" | "custom"; importPath: string };
  /**
   * Replaces the input type the generator picks: wherever it would write the widget named on the
   * left, it writes the one on the right. `{ date: "jalali-date" }` gives every date field a
   * Persian calendar. Only newly generated forms are affected.
   */
  defaultWidgets?: Record<string, string>;
  /**
   * `strict: true`: every generated form, table and action must say who may use it, by a rule
   * in the entity's access file or by being listed there as `public`. `ftg validate` fails
   * for the ones that say nothing. Without it, what has no rule is open to everyone.
   */
  access?: { strict?: boolean };
  /** Names registered by the project in `<root>/registry`. Lets `ftg validate` check references. */
  registry?: {
    widgets?: string[];
    dataSources?: string[];
    /** Names of the functions that send a file somewhere and give back what to store, for `file` and `image` fields. */
    uploaders?: string[];
    transforms?: string[];
    cells?: string[];
    tableFeatures?: string[];
    actions?: string[];
    /** Every permission key the backend knows. When set, `ftg validate` rejects access rules that use any other key. */
    permissionKeys?: string[];
  };
};
