// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { cloneElement, createContext, isValidElement, useContext, type ReactElement, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { baseUi } from "../src/base-ui";

afterEach(cleanup);

/**
 * Stand-ins with Base UI's API, recording what they receive: the adapters are judged by the
 * props they hand to the project's components.
 */
const seen: Record<string, Record<string, unknown>> = {};
const record = (name: string, props: Record<string, unknown>) => {
  seen[name] = props;
};

function BaseSelect(props: { value?: string | null; items?: unknown; onValueChange?: (value: string | null, details: unknown) => void; children?: ReactNode }) {
  record("Select", props);
  return (
    <div>
      <button type="button" onClick={() => props.onValueChange?.("b", {})}>
        pick b
      </button>
      <button type="button" onClick={() => props.onValueChange?.(null, {})}>
        clear
      </button>
      {props.children}
    </div>
  );
}
const BaseSelectItem = ({ value, children }: { value: string; children?: ReactNode }) => <div data-value={value}>{children}</div>;
const BaseSelectContent = ({ children }: { children?: ReactNode }) => <div>{children}</div>;

describe("Select", () => {
  const Select = baseUi.Select(BaseSelect);
  const SelectItem = baseUi.SelectItem(BaseSelectItem);

  it("passes the items' labels so the trigger shows a label, not the raw value", () => {
    render(
      <Select value="a">
        <BaseSelectContent>
          <SelectItem value="a">Alpha</SelectItem>
          {[<SelectItem key="b" value="b">Beta</SelectItem>]}
          <>
            <SelectItem value="c">Gamma</SelectItem>
          </>
        </BaseSelectContent>
      </Select>,
    );
    expect(seen.Select?.items).toEqual([
      { value: "a", label: "Alpha" },
      { value: "b", label: "Beta" },
      { value: "c", label: "Gamma" },
    ]);
    expect(seen.Select?.value).toBe("a");
  });

  it('maps the engines\' "" (nothing chosen) to null and null back to ""', () => {
    const onValueChange = vi.fn();
    render(<Select value="" onValueChange={onValueChange} />);
    expect(seen.Select?.value).toBeNull();
    fireEvent.click(screen.getByText("pick b"));
    fireEvent.click(screen.getByText("clear"));
    expect(onValueChange.mock.calls).toEqual([["b"], [""]]);
  });

  it("stays uncontrolled when the engine passes no value", () => {
    render(<Select />);
    expect(seen.Select?.value).toBeUndefined();
  });
});

describe("RadioGroup", () => {
  it("hands the engines a string, with no event details", () => {
    const Group = baseUi.RadioGroup((props: { onValueChange?: (value: unknown, details: unknown) => void }) => (
      <button type="button" onClick={() => props.onValueChange?.(2, {})}>
        choose
      </button>
    ));
    const onValueChange = vi.fn();
    render(<Group value="1" onValueChange={onValueChange} />);
    fireEvent.click(screen.getByText("choose"));
    expect(onValueChange).toHaveBeenCalledWith("2");
  });
});

describe("Checkbox", () => {
  const Box = baseUi.Checkbox((props: { checked?: boolean; indeterminate?: boolean; onCheckedChange?: (checked: boolean, details: unknown) => void }) => {
    record("Checkbox", props);
    return (
      <button type="button" onClick={() => props.onCheckedChange?.(!props.checked, {})}>
        box
      </button>
    );
  });

  it('turns "indeterminate" into Base UI\'s separate indeterminate prop', () => {
    render(<Box checked="indeterminate" />);
    expect(seen.Checkbox).toMatchObject({ checked: false, indeterminate: true });
    cleanup();
    render(<Box checked />);
    expect(seen.Checkbox).toMatchObject({ checked: true, indeterminate: false });
  });

  it("reports the new state without event details, and leaves an uncontrolled box alone", () => {
    const onCheckedChange = vi.fn();
    render(<Box checked="indeterminate" onCheckedChange={onCheckedChange} aria-label="Select all" />);
    fireEvent.click(screen.getByText("box"));
    expect(onCheckedChange).toHaveBeenCalledWith(true);
    expect(seen.Checkbox?.["aria-label"]).toBe("Select all");
    cleanup();
    render(<Box />);
    expect(seen.Checkbox && "checked" in seen.Checkbox).toBe(false);
  });
});

describe("DropdownMenu", () => {
  it("makes the engine's button the trigger through render, as Radix does with asChild", () => {
    const Trigger = baseUi.DropdownMenuTrigger(({ render: element, children }: { render?: ReactElement; children?: ReactNode }) =>
      element && isValidElement(element) ? cloneElement(element as ReactElement<{ "data-trigger"?: string }>, { "data-trigger": "yes" }) : <button type="button">{children}</button>,
    );
    render(
      <Trigger asChild>
        <button type="button">Row actions</button>
      </Trigger>,
    );
    expect(screen.getByText("Row actions").getAttribute("data-trigger")).toBe("yes");
    cleanup();
    render(<Trigger>plain</Trigger>);
    expect(screen.getByRole("button").textContent).toBe("plain");
  });

  it("calls onSelect on click, and keeps Base UI's own handler from closing the menu when it is prevented", () => {
    const prevented = vi.fn();
    const Item = baseUi.DropdownMenuItem(({ onClick, children, variant }: { onClick?: (event: unknown) => void; children?: ReactNode; variant?: string }) => (
      <button
        type="button"
        data-variant={variant}
        onClick={(event) => {
          // Base UI adds this to the event it hands the component's handler.
          Object.assign(event, { preventBaseUIHandler: prevented });
          onClick?.(event);
        }}
      >
        {children}
      </button>
    ));
    const onSelect = vi.fn();
    render(
      <>
        <Item variant="destructive" onSelect={onSelect}>
          Delete
        </Item>
        <Item onSelect={(event) => event.preventDefault()}>Stay open</Item>
      </>,
    );
    fireEvent.click(screen.getByText("Delete"));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect.mock.calls[0]?.[0]).toBeInstanceOf(Event);
    expect(screen.getByText("Delete").getAttribute("data-variant")).toBe("destructive");
    expect(prevented).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("Stay open"));
    expect(prevented).toHaveBeenCalledTimes(1);
  });

  it("passes checkbox items through with onSelect on click", () => {
    const onSelect = vi.fn();
    const onCheckedChange = vi.fn();
    const Item = baseUi.DropdownMenuCheckboxItem(({ onClick, checked, onCheckedChange: change, children }: { onClick?: (event: unknown) => void; checked?: boolean; onCheckedChange?: (checked: boolean, details: unknown) => void; children?: ReactNode }) => (
      <button
        type="button"
        role="menuitemcheckbox"
        aria-checked={checked}
        onClick={(event) => {
          onClick?.(event);
          change?.(!checked, {});
        }}
      >
        {children}
      </button>
    ));
    render(
      <Item checked onSelect={onSelect} onCheckedChange={onCheckedChange}>
        Email
      </Item>,
    );
    fireEvent.click(screen.getByRole("menuitemcheckbox"));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onCheckedChange).toHaveBeenCalledWith(false, {});
  });

  it("puts the label in a group, which Base UI requires", () => {
    const InGroup = createContext(false);
    const Group = ({ children }: { children?: ReactNode }) => (
      <div role="group">
        <InGroup.Provider value>{children}</InGroup.Provider>
      </div>
    );
    const Label = ({ children }: { children?: ReactNode }) => {
      if (!useContext(InGroup)) throw new Error("Base UI: MenuGroupContext is missing.");
      return <span>{children}</span>;
    };
    const Adapted = baseUi.DropdownMenuLabel(Label, Group);
    render(<Adapted>Columns</Adapted>);
    expect(screen.getByRole("group").textContent).toBe("Columns");
  });
});
