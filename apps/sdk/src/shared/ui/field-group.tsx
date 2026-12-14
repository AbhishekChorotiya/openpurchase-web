// A labelled row that lays several fields out side by side and exposes them to assistive tech as one group.
import type { ReactNode } from "react";
import { Group } from "react-aria-components";
import { tv } from "tailwind-variants/lite";

const fieldGroup = tv({ base: "flex flex-wrap gap-inline" });

export interface FieldGroupProps {
  /** Accessible name of the group, such as "Card details". */
  readonly label: string;
  readonly children: ReactNode;
  readonly className?: string;
}

export function FieldGroup({ label, children, className }: FieldGroupProps) {
  return (
    <Group aria-label={label} className={fieldGroup({ class: className })} data-part="container">
      {children}
    </Group>
  );
}
