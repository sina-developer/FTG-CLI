import { Children, isValidElement, type ComponentType, type ReactElement, type ReactNode, type SyntheticEvent } from "react";
import type { FtgTableUiContract, FtgUiContract } from "../core/ui-contract";

/**
 * Adapters for shadcn/ui built on Base UI (`"style": "base-…"` in components.json).
 *
 * The engines speak the Radix flavour of shadcn: `onValueChange(value: string)`, `checked:
 * "indeterminate"`, `asChild` triggers, `onSelect` menu items. Base UI differs in exactly those
 * places, so `ftg.ui.ts` wraps the few components that need it and passes the rest through:
 *
 *   Select: baseUi.Select(Select),
 *   Checkbox: baseUi.Checkbox(Checkbox),
 *
 * Each adapter takes the project's own component, so the look stays the project's.
 */

// The project's components are typed loosely on purpose: shadcn's Base UI components are
// generic (Select<Value, Multiple>) and carry many more props than the engines pass.
type Kit = ComponentType<any>;

type Contract = FtgUiContract & FtgTableUiContract;
type PropsOf<K extends keyof Contract> = Contract[K] extends ComponentType<infer P> | undefined ? P : never;

/** Base UI merges handlers and lets the component's own handler skip the built-in one. */
type BaseUiEvent = SyntheticEvent & { preventBaseUIHandler?: () => void };

const SELECT_ITEM = Symbol.for("ftg.base-ui.select-item");
type SelectItemOption = { value: string; label: ReactNode };

/** Finds the adapted SelectItems under a Select, so its trigger can show the chosen item's label. */
function collectItems(node: ReactNode, out: SelectItemOption[]): SelectItemOption[] {
  Children.forEach(node, (child) => {
    if (!isValidElement(child)) return;
    const props = (child as ReactElement<{ value?: unknown; children?: ReactNode }>).props;
    if ((child.type as { [SELECT_ITEM]?: boolean })[SELECT_ITEM]) {
      out.push({ value: String(props.value), label: props.children });
      return;
    }
    if (props.children !== undefined) collectItems(props.children, out);
  });
  return out;
}

function named<T extends ComponentType<never>>(component: T, name: string): T {
  (component as { displayName?: string }).displayName = `ftg(${name})`;
  return component;
}

/**
 * Select: Base UI reports `null` for "nothing chosen" and shows the raw value in the trigger
 * unless it is given the items' labels. "" is the engines' "nothing chosen", as with Radix.
 */
function Select(Root: Kit): ComponentType<PropsOf<"Select">> {
  return named(({ value, onValueChange, disabled, children }: PropsOf<"Select">) => (
    <Root
      value={value === undefined ? undefined : value === "" ? null : value}
      onValueChange={(next: unknown) => onValueChange?.(next === null || next === undefined ? "" : String(next))}
      disabled={disabled}
      items={collectItems(children, [])}
    >
      {children}
    </Root>
  ), "Select");
}

/** SelectItem: unchanged, but marked so the Select above can find its label. */
function SelectItem(Item: Kit): ComponentType<PropsOf<"SelectItem">> {
  const Adapted = named((props: PropsOf<"SelectItem">) => <Item {...props} />, "SelectItem");
  (Adapted as unknown as Record<symbol, boolean>)[SELECT_ITEM] = true;
  return Adapted;
}

/** RadioGroup: Base UI's value is `unknown`; the engines' radios always carry strings. */
function RadioGroup(Group: Kit): ComponentType<PropsOf<"RadioGroup">> {
  return named(({ onValueChange, ...props }: PropsOf<"RadioGroup">) => (
    <Group {...props} onValueChange={onValueChange ? (next: unknown) => onValueChange(next === null || next === undefined ? "" : String(next)) : undefined} />
  ), "RadioGroup");
}

/** Checkbox: Radix folds "indeterminate" into `checked`; Base UI has a separate `indeterminate`. */
function Checkbox(Box: Kit): ComponentType<PropsOf<"Checkbox">> {
  return named(({ checked, onCheckedChange, ...props }: PropsOf<"Checkbox">) => (
    <Box
      {...props}
      {...(checked === undefined ? {} : { checked: checked === true, indeterminate: checked === "indeterminate" })}
      onCheckedChange={onCheckedChange ? (next: boolean) => onCheckedChange(next) : undefined}
    />
  ), "Checkbox");
}

/** Menu trigger: Radix's `asChild` is Base UI's `render`: the engine's button becomes the trigger. */
function DropdownMenuTrigger(Trigger: Kit): ComponentType<PropsOf<"DropdownMenuTrigger">> {
  return named(({ asChild, children }: PropsOf<"DropdownMenuTrigger">) =>
    asChild && isValidElement(children) ? <Trigger render={children} /> : <Trigger>{children}</Trigger>,
  "DropdownMenuTrigger");
}

/** Radix's `onSelect(event)` is Base UI's `onClick`; `event.preventDefault()` keeps the menu open in both. */
function selectHandler(onSelect: ((event: Event) => void) | undefined) {
  if (!onSelect) return undefined;
  return (event: BaseUiEvent) => {
    onSelect(event.nativeEvent);
    if (event.nativeEvent.defaultPrevented) event.preventBaseUIHandler?.();
  };
}

function DropdownMenuItem(Item: Kit): ComponentType<PropsOf<"DropdownMenuItem">> {
  return named(({ onSelect, ...props }: PropsOf<"DropdownMenuItem">) => <Item {...props} onClick={selectHandler(onSelect)} />, "DropdownMenuItem");
}

/**
 * Checkbox items toggle on click. Base UI keeps the menu open after a checkbox item by default,
 * which is what the engines ask Radix for with `preventDefault()`, so `onSelect` is only called.
 */
function DropdownMenuCheckboxItem(Item: Kit): ComponentType<PropsOf<"DropdownMenuCheckboxItem">> {
  return named(({ onSelect, ...props }: PropsOf<"DropdownMenuCheckboxItem">) => (
    <Item {...props} onClick={onSelect ? (event: BaseUiEvent) => onSelect(event.nativeEvent) : undefined} />
  ), "DropdownMenuCheckboxItem");
}

/** Base UI only allows a menu label inside a group (it throws otherwise), so the label brings its own. */
function DropdownMenuLabel(Label: Kit, Group: Kit): ComponentType<PropsOf<"DropdownMenuLabel">> {
  return named(({ children }: PropsOf<"DropdownMenuLabel">) => (
    <Group>
      <Label>{children}</Label>
    </Group>
  ), "DropdownMenuLabel");
}

/** The adapters `ftg.ui.ts` uses for shadcn/ui on Base UI. Everything not listed passes through as it is. */
export const baseUi = {
  Select,
  SelectItem,
  RadioGroup,
  Checkbox,
  DropdownMenuTrigger,
  DropdownMenuItem,
  DropdownMenuCheckboxItem,
  DropdownMenuLabel,
};
