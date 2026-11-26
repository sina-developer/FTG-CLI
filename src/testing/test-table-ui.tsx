import { Children, cloneElement, createContext, isValidElement, useContext, useState, type ReactElement, type ReactNode } from "react";
import type { FtgTableUiContract } from "../core/ui-contract";

const MenuContext = createContext<{ open: boolean; setOpen: (open: boolean) => void }>({ open: false, setOpen: () => undefined });
const DialogContext = createContext<{ open: boolean; onOpenChange?: (open: boolean) => void }>({ open: false });

/**
 * The table half of the native-element test kit: real table elements, plain checkboxes, menus
 * that open in place and dialogs without portals. Enough to click through a table in a test.
 */
export const testTableUi: FtgTableUiContract = {
  Table: (props) => <table {...props} />,
  TableHeader: (props) => <thead {...props} />,
  TableBody: (props) => <tbody {...props} />,
  TableRow: (props) => <tr {...props} />,
  TableHead: (props) => <th scope="col" {...props} />,
  TableCell: (props) => <td {...props} />,

  Checkbox: ({ checked, onCheckedChange, ...props }) => (
    <input
      type="checkbox"
      checked={checked === true}
      ref={(element) => {
        if (element) element.indeterminate = checked === "indeterminate";
      }}
      onChange={(event) => onCheckedChange?.(event.target.checked)}
      {...props}
    />
  ),

  DropdownMenu: ({ children }) => {
    const [open, setOpen] = useState(false);
    return <MenuContext.Provider value={{ open, setOpen }}>{children}</MenuContext.Provider>;
  },
  DropdownMenuTrigger: ({ children }) => {
    const menu = useContext(MenuContext);
    const child = Children.only(children);
    // `asChild`: the trigger is the button the engine passes in.
    if (!isValidElement(child)) return null;
    const element = child as ReactElement<{ onClick?: () => void; "aria-expanded"?: boolean; "aria-haspopup"?: string }>;
    return cloneElement(element, { onClick: () => menu.setOpen(!menu.open), "aria-expanded": menu.open, "aria-haspopup": "menu" });
  },
  DropdownMenuContent: ({ children }) => (useContext(MenuContext).open ? <div role="menu">{children}</div> : null),
  DropdownMenuItem: ({ onSelect, disabled, children }) => {
    const menu = useContext(MenuContext);
    return (
      <button
        type="button"
        role="menuitem"
        disabled={disabled}
        onClick={() => {
          onSelect?.(new Event("select"));
          menu.setOpen(false);
        }}
      >
        {children}
      </button>
    );
  },
  DropdownMenuCheckboxItem: ({ checked, onCheckedChange, disabled, children }) => (
    <button type="button" role="menuitemcheckbox" aria-checked={checked === true} disabled={disabled} onClick={() => onCheckedChange?.(!checked)}>
      {children}
    </button>
  ),
  DropdownMenuLabel: ({ children }) => <div>{children}</div>,
  DropdownMenuSeparator: () => <hr />,

  Badge: ({ variant: _variant, ...props }) => <span data-badge {...props} />,
  Skeleton: (props) => <span data-skeleton {...props} />,

  Dialog: ({ open, onOpenChange, children }) => <DialogContext.Provider value={{ open: open === true, onOpenChange }}>{children}</DialogContext.Provider>,
  DialogContent: ({ children }: { children?: ReactNode }) => (useContext(DialogContext).open ? <div role="dialog">{children}</div> : null),
  DialogHeader: ({ children }) => <div>{children}</div>,
  DialogTitle: ({ children }) => <h2>{children}</h2>,
  DialogDescription: ({ children }) => <p>{children}</p>,
  DialogFooter: ({ children }) => <div>{children}</div>,
};
