// A small card-network badge: the network's own markup when given, else a generic card icon.
import type { ReactNode } from "react";
import { tv } from "tailwind-variants/lite";

const brandBadge = tv({
  base: "inline-flex h-icon min-w-icon items-center justify-center text-secondary",
});

export interface BrandBadgeProps {
  /** Accessible name, such as "Visa" or "Card". */
  readonly label: string;
  /** Network artwork as JSX (text or SVG); never an HTML string. */
  readonly children?: ReactNode;
}

export function BrandBadge({ label, children }: BrandBadgeProps) {
  return (
    <span role="img" aria-label={label} className={brandBadge()} data-part="brand">
      {children ?? <GenericCardIcon />}
    </span>
  );
}

function GenericCardIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="24"
      height="24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      aria-hidden="true"
    >
      <rect x="2.75" y="5.75" width="18.5" height="12.5" rx="2" />
      <path d="M3 10h18" />
    </svg>
  );
}
