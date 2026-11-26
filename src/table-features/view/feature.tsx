import type { TableFeatureProps } from "../types";

export function Feature({ runtime }: TableFeatureProps) {
  const { ui, t, layout, setLayout } = runtime;
  const compact = layout.density === "compact";
  return (
    <ui.DropdownMenu>
      <ui.DropdownMenuTrigger asChild>
        <ui.Button type="button" variant="outline" size="sm">
          {t("ftg.table.view")}
        </ui.Button>
      </ui.DropdownMenuTrigger>
      <ui.DropdownMenuContent align="end">
        <ui.DropdownMenuLabel>{t("ftg.table.columns")}</ui.DropdownMenuLabel>
        {layout.order.map((name) => {
          const column = runtime.allColumns.find((entry) => entry.name === name);
          if (!column) return null;
          const visible = !layout.hidden.includes(name);
          return (
            <ui.DropdownMenuCheckboxItem
              key={name}
              checked={visible}
              // The last visible column stays: an empty table helps nobody.
              disabled={visible && runtime.columns.length <= 1}
              // Keep the menu open, so several columns can be switched in one go.
              onSelect={(event) => event.preventDefault()}
              onCheckedChange={(checked) =>
                setLayout((current) => ({ ...current, hidden: checked ? current.hidden.filter((entry) => entry !== name) : [...current.hidden, name] }))
              }
            >
              {t(column.header)}
            </ui.DropdownMenuCheckboxItem>
          );
        })}
        <ui.DropdownMenuSeparator />
        <ui.DropdownMenuCheckboxItem
          checked={compact}
          onSelect={(event) => event.preventDefault()}
          onCheckedChange={(checked) => setLayout((current) => ({ ...current, density: checked ? "compact" : "comfortable" }))}
        >
          {t("ftg.table.compact")}
        </ui.DropdownMenuCheckboxItem>
        <ui.DropdownMenuItem disabled={runtime.layoutIsDefault} onSelect={() => runtime.resetLayout()}>
          {t("ftg.table.reset")}
        </ui.DropdownMenuItem>
      </ui.DropdownMenuContent>
    </ui.DropdownMenu>
  );
}
