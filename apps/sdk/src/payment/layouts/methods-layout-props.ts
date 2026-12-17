// What every layout of the methods receives: the layout never owns state, it shows `selected` and reports a pick.
import type { ReactNode } from "react";

import type { ViewMethod } from "../selection/selection-view.js";

export interface MethodsLayoutProps {
  readonly methods: readonly ViewMethod[];
  readonly selected: ViewMethod | undefined;
  readonly isDisabled: boolean;
  readonly onSelect: (method: ViewMethod) => void;
  /** Closes the open method (accordion and list). */
  readonly onCollapse: () => void;
  readonly panelFor: (method: ViewMethod) => ReactNode;
}
