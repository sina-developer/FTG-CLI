import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { FtgUiContract } from "../core/ui-contract";

type SelectState = {
  value?: string;
  onValueChange?: (value: string) => void;
  disabled?: boolean;
  items: { value: string; label: ReactNode; disabled?: boolean }[];
  register: (value: string, label: ReactNode, disabled?: boolean) => void;
  unregister: (value: string) => void;
};
const SelectContext = createContext<SelectState | null>(null);
const RadioContext = createContext<{ value?: string; onValueChange?: (value: string) => void }>({});
const TabsContext = createContext<{ value?: string; onValueChange?: (value: string) => void }>({});

/**
 * A UI kit made of native elements that satisfies the UI contract. Form tests use it so they
 * check the form's data contract (fields, validation, payload, server errors) quickly and
 * without depending on how a real kit renders popovers in a simulated DOM.
 */
export const testUi: FtgUiContract = {
  Input: (props) => <input {...props} />,
  Textarea: (props) => <textarea {...props} />,
  Button: ({ variant: _variant, ...props }) => <button {...props} />,
  Label: (props) => <label {...props} />,
  Switch: ({ checked, onCheckedChange, ...props }) => (
    <input type="checkbox" role="switch" checked={checked ?? false} onChange={(event) => onCheckedChange?.(event.target.checked)} {...props} />
  ),
  Select: ({ children, ...props }) => {
    const [items, setItems] = useState<SelectState["items"]>([]);
    const register = (value: string, label: ReactNode, disabled?: boolean) =>
      setItems((current) => (current.some((item) => item.value === value) ? current : [...current, { value, label, disabled }]));
    // An item that is no longer drawn is no longer a choice.
    const unregister = (value: string) => setItems((current) => current.filter((item) => item.value !== value));
    return <SelectContext.Provider value={{ ...props, items, register, unregister }}>{children}</SelectContext.Provider>;
  },
  SelectTrigger: ({ children: _children, className: _className, ...props }) => {
    const select = useContext(SelectContext);
    return (
      <select {...props} value={select?.value ?? ""} disabled={select?.disabled} onChange={(event) => select?.onValueChange?.(event.target.value)}>
        <option value="" />
        {select?.items.map((item) => (
          <option key={item.value} value={item.value} disabled={item.disabled}>
            {item.label}
          </option>
        ))}
      </select>
    );
  },
  SelectValue: () => null,
  SelectContent: ({ children }) => <>{children}</>,
  SelectItem: ({ value, disabled, children }) => {
    const select = useContext(SelectContext);
    useEffect(() => select?.register(value, children, disabled));
    const unregister = select?.unregister;
    // eslint-disable-next-line react-hooks/exhaustive-deps
    useEffect(() => () => unregister?.(value), [value]);
    return null;
  },
  RadioGroup: ({ value, onValueChange, children, className: _className, ...props }) => (
    <RadioContext.Provider value={{ value, onValueChange }}>
      <div role="radiogroup" {...props}>
        {children}
      </div>
    </RadioContext.Provider>
  ),
  RadioGroupItem: ({ value, id }) => {
    const group = useContext(RadioContext);
    return <input type="radio" id={id} value={value} checked={group.value === value} onChange={() => group.onValueChange?.(value)} />;
  },
  Tabs: ({ value, onValueChange, children }) => <TabsContext.Provider value={{ value, onValueChange }}>{children}</TabsContext.Provider>,
  TabsList: ({ children }) => <div role="tablist">{children}</div>,
  TabsTrigger: ({ value, children }) => {
    const tabs = useContext(TabsContext);
    return (
      <button type="button" role="tab" aria-selected={tabs.value === value} onClick={() => tabs.onValueChange?.(value)}>
        {children}
      </button>
    );
  },
  TabsContent: ({ value, children }) => (useContext(TabsContext).value === value ? <div role="tabpanel">{children}</div> : null),
};
