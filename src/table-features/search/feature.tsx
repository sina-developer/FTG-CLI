import { DebouncedInput } from "../shared";
import type { TableFeatureProps } from "../types";

export function Feature({ runtime }: TableFeatureProps) {
  return <DebouncedInput runtime={runtime} value={runtime.state.search} onChange={(search) => runtime.setState({ search })} label={runtime.t("ftg.table.search")} />;
}
