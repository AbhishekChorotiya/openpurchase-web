// The tabs layout: React Aria Tabs with manual activation, so arrowing across the tabs asks for no projection; a tab is
// chosen with Enter or Space (or a click). A saved card being the selection is the element's case (it hides the tabs).
import { Tab, TabList, TabPanel, Tabs } from "react-aria-components";

import { selectionKeyOf } from "../selection/reducer.js";
import { methodLabel, usePaymentMessage } from "../payment-text.js";
import { selectionId } from "../selection/selection-id.js";
import type { MethodsLayoutProps } from "./methods-layout-props.js";

export function TabsLayout({
  methods,
  selected,
  isDisabled,
  onSelect,
  panelFor,
}: MethodsLayoutProps) {
  const message = usePaymentMessage();
  const selectedId = selected && selectionId(selectionKeyOf(selected));
  return (
    <Tabs
      keyboardActivation="manual"
      isDisabled={isDisabled}
      {...(selectedId !== undefined && { selectedKey: selectedId })}
      onSelectionChange={(key) => {
        const picked = methods.find((method) => selectionId(selectionKeyOf(method)) === key);
        if (picked) onSelect(picked);
      }}
      className="flex flex-col gap-stack"
    >
      <TabList
        aria-label={message("payment.group.label")}
        className="flex flex-wrap gap-inline"
        data-part="container"
      >
        {methods.map((method) => (
          <Tab
            key={selectionId(selectionKeyOf(method))}
            id={selectionId(selectionKeyOf(method))}
            data-part="tab"
            className="cursor-pointer rounded-control border border-border bg-surface px-control-x py-control-y text-base text-primary data-[selected]:border-border-selected data-[selected]:bg-surface-selected data-[focus-visible]:outline-2 data-[focus-visible]:outline-offset-1 data-[focus-visible]:outline-focus-ring data-[disabled]:text-disabled"
          >
            <span data-part="tab-label">{methodLabel(message, method.type)}</span>
          </Tab>
        ))}
      </TabList>
      {methods.map((method) => (
        <TabPanel
          key={selectionId(selectionKeyOf(method))}
          id={selectionId(selectionKeyOf(method))}
        >
          {panelFor(method)}
        </TabPanel>
      ))}
    </Tabs>
  );
}
