import type { ChangeEvent, ClipboardEvent, ComponentType, CSSProperties, FocusEvent, KeyboardEvent, ReactNode } from "react";

/**
 * The primitives the engines draw with. The project injects its UI kit once in `ftg.ui.ts`.
 *
 * Each entry lists only the props the engines pass, so any kit whose components accept at
 * least these props satisfies the contract (shadcn/ui does, and so does a kit built on it).
 *
 * Versioning: adding an optional primitive (`?`) is a minor release; adding a required one is major.
 */
export const UI_CONTRACT_VERSION = 1;

type Common = {
  id?: string;
  className?: string;
  disabled?: boolean;
  "aria-invalid"?: boolean;
  "aria-describedby"?: string;
  "aria-label"?: string;
};

export type FtgInputProps = Common & {
  type?: string;
  name?: string;
  value?: string | number;
  placeholder?: string;
  inputMode?: "text" | "numeric" | "decimal" | "tel" | "email" | "url";
  autoComplete?: string;
  dir?: "ltr" | "rtl" | "auto";
  maxLength?: number;
  /** The earliest and latest value of a date box. */
  min?: string | number;
  max?: string | number;
  /** A box that searches says so to a screen reader. */
  role?: "combobox";
  "aria-expanded"?: boolean;
  "aria-controls"?: string;
  "aria-autocomplete"?: "list";
  onChange?: (event: ChangeEvent<HTMLInputElement>) => void;
  onBlur?: (event: FocusEvent<HTMLInputElement>) => void;
  onFocus?: (event: FocusEvent<HTMLInputElement>) => void;
  onKeyDown?: (event: KeyboardEvent<HTMLInputElement>) => void;
  onPaste?: (event: ClipboardEvent<HTMLInputElement>) => void;
};

export type FtgTextareaProps = Common & {
  name?: string;
  value?: string;
  placeholder?: string;
  rows?: number;
  onChange?: (event: ChangeEvent<HTMLTextAreaElement>) => void;
  onBlur?: (event: FocusEvent<HTMLTextAreaElement>) => void;
};

export type FtgButtonProps = {
  type?: "button" | "submit" | "reset";
  variant?: "default" | "outline" | "ghost" | "secondary" | "destructive" | "link";
  size?: "default" | "sm" | "lg" | "icon";
  disabled?: boolean;
  className?: string;
  title?: string;
  "aria-label"?: string;
  onClick?: () => void;
  children?: ReactNode;
};

export type FtgUiContract = {
  Input: ComponentType<FtgInputProps>;
  Textarea: ComponentType<FtgTextareaProps>;
  Button: ComponentType<FtgButtonProps>;
  Label: ComponentType<{ htmlFor?: string; className?: string; children?: ReactNode }>;
  Switch: ComponentType<Common & { checked?: boolean; onCheckedChange?: (checked: boolean) => void }>;

  Select: ComponentType<{
    value?: string;
    onValueChange?: (value: string) => void;
    disabled?: boolean;
    children?: ReactNode;
  }>;
  SelectTrigger: ComponentType<Common & { children?: ReactNode }>;
  /** `children` replaces the text shown for the chosen item (a tree select shows the full path). */
  SelectValue: ComponentType<{ placeholder?: string; children?: ReactNode }>;
  SelectContent: ComponentType<{ children?: ReactNode }>;
  SelectItem: ComponentType<{ value: string; disabled?: boolean; children?: ReactNode }>;

  RadioGroup: ComponentType<
    Common & { value?: string; onValueChange?: (value: string) => void; children?: ReactNode }
  >;
  RadioGroupItem: ComponentType<{ value: string; id?: string }>;

  Tabs: ComponentType<{
    value?: string;
    onValueChange?: (value: string) => void;
    className?: string;
    children?: ReactNode;
  }>;
  TabsList: ComponentType<{ className?: string; children?: ReactNode }>;
  TabsTrigger: ComponentType<{ value: string; className?: string; children?: ReactNode }>;
  TabsContent: ComponentType<{ value: string; className?: string; children?: ReactNode }>;
} & Partial<FtgTableUiContract>;

type Cell = { className?: string; style?: CSSProperties; children?: ReactNode };

/**
 * The primitives tables draw with. Optional in the contract, so a project that only uses forms
 * does not need them; `ftg generate table` adds them to `ftg.ui.ts`.
 */
export type FtgTableUiContract = {
  Table: ComponentType<Cell>;
  TableHeader: ComponentType<Cell>;
  TableBody: ComponentType<Cell>;
  TableRow: ComponentType<Cell & { "data-state"?: string }>;
  TableHead: ComponentType<Cell & { "aria-sort"?: "ascending" | "descending" | "none"; colSpan?: number }>;
  TableCell: ComponentType<Cell & { colSpan?: number }>;

  Checkbox: ComponentType<{
    id?: string;
    checked?: boolean | "indeterminate";
    onCheckedChange?: (checked: boolean | "indeterminate") => void;
    disabled?: boolean;
    "aria-label"?: string;
  }>;

  DropdownMenu: ComponentType<{ children?: ReactNode }>;
  DropdownMenuTrigger: ComponentType<{ asChild?: boolean; children?: ReactNode }>;
  DropdownMenuContent: ComponentType<{ align?: "start" | "center" | "end"; className?: string; children?: ReactNode }>;
  DropdownMenuItem: ComponentType<{ onSelect?: (event: Event) => void; disabled?: boolean; variant?: "default" | "destructive"; children?: ReactNode }>;
  DropdownMenuCheckboxItem: ComponentType<{ checked?: boolean; onCheckedChange?: (checked: boolean) => void; onSelect?: (event: Event) => void; disabled?: boolean; children?: ReactNode }>;
  DropdownMenuLabel: ComponentType<{ children?: ReactNode }>;
  DropdownMenuSeparator: ComponentType<Record<string, never>>;

  Badge: ComponentType<{ variant?: "default" | "secondary" | "destructive" | "outline"; className?: string; children?: ReactNode }>;
  Skeleton: ComponentType<{ className?: string }>;

  Dialog: ComponentType<{ open?: boolean; onOpenChange?: (open: boolean) => void; children?: ReactNode }>;
  DialogContent: ComponentType<{ className?: string; children?: ReactNode }>;
  DialogHeader: ComponentType<{ children?: ReactNode }>;
  DialogTitle: ComponentType<{ children?: ReactNode }>;
  DialogDescription: ComponentType<{ children?: ReactNode }>;
  DialogFooter: ComponentType<{ children?: ReactNode }>;
};

/** Primitives every table needs, in the order they are listed in `ftg.ui.ts`. */
export const tablePrimitives = [
  "Table", "TableHeader", "TableBody", "TableRow", "TableHead", "TableCell",
  "Checkbox",
  "DropdownMenu", "DropdownMenuTrigger", "DropdownMenuContent", "DropdownMenuItem", "DropdownMenuCheckboxItem", "DropdownMenuLabel", "DropdownMenuSeparator",
  "Badge", "Skeleton",
  "Dialog", "DialogContent", "DialogHeader", "DialogTitle", "DialogDescription", "DialogFooter",
] as const satisfies readonly (keyof FtgTableUiContract)[];

export type FtgUiPrimitive = keyof FtgUiContract;

/** Which shadcn/ui component file provides each primitive. `ftg init` installs what is missing. */
export const shadcnComponentFor: Record<FtgUiPrimitive, string> = {
  Input: "input",
  Textarea: "textarea",
  Button: "button",
  Label: "label",
  Switch: "switch",
  Select: "select",
  SelectTrigger: "select",
  SelectValue: "select",
  SelectContent: "select",
  SelectItem: "select",
  RadioGroup: "radio-group",
  RadioGroupItem: "radio-group",
  Tabs: "tabs",
  TabsList: "tabs",
  TabsTrigger: "tabs",
  TabsContent: "tabs",
  Table: "table",
  TableHeader: "table",
  TableBody: "table",
  TableRow: "table",
  TableHead: "table",
  TableCell: "table",
  Checkbox: "checkbox",
  DropdownMenu: "dropdown-menu",
  DropdownMenuTrigger: "dropdown-menu",
  DropdownMenuContent: "dropdown-menu",
  DropdownMenuItem: "dropdown-menu",
  DropdownMenuCheckboxItem: "dropdown-menu",
  DropdownMenuLabel: "dropdown-menu",
  DropdownMenuSeparator: "dropdown-menu",
  Badge: "badge",
  Skeleton: "skeleton",
  Dialog: "dialog",
  DialogContent: "dialog",
  DialogHeader: "dialog",
  DialogTitle: "dialog",
  DialogDescription: "dialog",
  DialogFooter: "dialog",
};

/**
 * shadcn/ui is built on Radix (the API the contract follows) or on Base UI. For Base UI, these
 * primitives go through an adapter from `ftg/base-ui` in `ftg.ui.ts`; the rest pass through as
 * they are. The value lists extra components of the same file an adapter needs.
 */
export const baseUiAdapters: Partial<Record<FtgUiPrimitive, string[]>> = {
  Select: [],
  SelectItem: [],
  RadioGroup: [],
  Checkbox: [],
  DropdownMenuTrigger: [],
  DropdownMenuItem: [],
  DropdownMenuCheckboxItem: [],
  DropdownMenuLabel: ["DropdownMenuGroup"],
};
