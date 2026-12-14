// The accordion layout: React Aria DisclosureGroup, one method open at a time; closing the open one is a collapse.
import {
  Button,
  Disclosure,
  DisclosureGroup,
  DisclosurePanel,
  Heading,
} from "react-aria-components";

import { keyOfMethod } from "../selection/reducer.js";
import { methodLabel, usePaymentMessage } from "../messages.js";
import { selectionId } from "./selection-id.js";
import type { MethodsLayoutProps } from "./types.js";

export function AccordionLayout({
  methods,
  selected,
  isDisabled,
  onSelect,
  onCollapse,
  panelFor,
}: MethodsLayoutProps) {
  const message = usePaymentMessage();
  const selectedId = selected && selectionId(keyOfMethod(selected));
  return (
    <DisclosureGroup
      isDisabled={isDisabled}
      expandedKeys={selectedId === undefined ? [] : [selectedId]}
      onExpandedChange={(keys) => {
        const picked = methods.find((method) => keys.has(selectionId(keyOfMethod(method))));
        if (picked) onSelect(picked);
        else onCollapse();
      }}
      className="flex flex-col gap-stack"
    >
      {methods.map((method) => (
        <Disclosure
          key={selectionId(keyOfMethod(method))}
          id={selectionId(keyOfMethod(method))}
          data-part="accordion-item"
          className="rounded-container border border-border bg-surface"
        >
          <Heading level={3} className="m-0 text-base">
            <Button
              slot="trigger"
              data-part="button"
              className="flex w-full cursor-pointer items-center justify-between px-control-x py-control-y text-start text-base text-primary data-[focus-visible]:outline-2 data-[focus-visible]:outline-offset-1 data-[focus-visible]:outline-focus-ring data-[disabled]:text-disabled"
            >
              {methodLabel(message, method.type)}
            </Button>
          </Heading>
          <DisclosurePanel className="px-control-x pb-control-y">
            {selectedId === selectionId(keyOfMethod(method)) ? panelFor(method) : null}
          </DisclosurePanel>
        </Disclosure>
      ))}
    </DisclosureGroup>
  );
}
