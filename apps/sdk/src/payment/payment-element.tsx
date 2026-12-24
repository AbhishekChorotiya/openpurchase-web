// The payment element: the saved cards, the methods in the chosen layout, and the consent of the selection. It reads the
// model's snapshot and sends only the customer's picks, entries and consent; the model owns the selection (doc 06).
import {
  type Ref,
  type RefObject,
  useEffect,
  useImperativeHandle,
  useRef,
  useSyncExternalStore,
} from "react";
import { Button } from "react-aria-components";

import { Consent } from "./method/consent.jsx";
import { AccordionLayout } from "./layouts/accordion-layout.jsx";
import { ListLayout } from "./layouts/list-layout.jsx";
import { TabsLayout } from "./layouts/tabs-layout.jsx";
import { MethodPanel } from "./method/method-panel.jsx";
import type { CardElementHandle } from "../shared/card-inputs/card-element.jsx";
import type { SplitFieldHandle } from "../shared/card-inputs/split-field-element.jsx";
import { methodLabel, usePaymentMessage } from "./payment-text.js";
import { SavedGroup } from "./saved/saved-group.jsx";
import { SavedRow } from "./saved/saved-row.jsx";
import { differentMethod, type ViewMethod } from "./selection/selection-view.js";
import type { PaymentStore } from "./store/payment-store.js";

export interface PaymentElementHandle {
  /** Focuses the first invalid input, else the selected tab or the first input. */
  focus(): void;
}

export interface PaymentElementProps {
  readonly ref?: Ref<PaymentElementHandle>;
  readonly model: PaymentStore;
  readonly cardInputs: {
    readonly card: RefObject<CardElementHandle | null>;
    readonly cvc: RefObject<SplitFieldHandle | null>;
  };
}

// In priority order: a selector list would return the first match in document order, so an earlier radio would win
// over the invalid input.
const FOCUS_TARGETS = [
  '[aria-invalid="true"]',
  "input:not(:disabled)",
  "select:not(:disabled)",
  '[role="tab"][aria-selected="true"]',
  "button:not(:disabled)",
];

function focusTarget(root: HTMLElement | null): HTMLElement | undefined {
  for (const selector of FOCUS_TARGETS) {
    const target = root?.querySelector<HTMLElement>(selector);
    if (target) return target;
  }
  return undefined;
}

export function PaymentElement({ ref, model, cardInputs }: PaymentElementProps) {
  const { card: cardRef, cvc: cvcRef } = cardInputs;
  const message = usePaymentMessage();
  const snapshot = useSyncExternalStore(model.subscribe, model.getSnapshot);
  const root = useRef<HTMLFieldSetElement>(null);
  // A frozen frame has its inputs disabled, so a focus request that arrives then is applied once the frame thaws and shows
  // the errors the refusal set (the confirm ends after the loader asks for focus).
  const isFocusPending = useRef(false);
  const isFrozen = snapshot.isFrozen;
  useImperativeHandle(ref, () => ({
    focus() {
      isFocusPending.current = model.getSnapshot().isFrozen;
      if (!isFocusPending.current) focusTarget(root.current)?.focus();
    },
  }));
  useEffect(() => {
    if (isFrozen || !isFocusPending.current) return;
    isFocusPending.current = false;
    focusTarget(root.current)?.focus();
  }, [isFrozen]);

  const { view, methods, saved, effective, options, issue, strip } = snapshot;
  const layout = options.layout ?? "tabs";
  const isDisabled = snapshot.isFrozen || options.readOnly === true;
  const selected = effective.kind === "method" ? effective.method : undefined;
  const selectedSavedId = effective.kind === "saved" ? effective.saved.id : undefined;
  const handleSelect = (method: ViewMethod): void => {
    model.dispatch({ type: "select.method", method });
  };
  const panelFor = (method: ViewMethod) => (
    <MethodPanel model={model} cardRef={cardRef} method={method} isDisabled={isDisabled} />
  );
  const layoutProps = {
    methods,
    selected,
    isDisabled,
    onSelect: handleSelect,
    onCollapse: () => {
      model.collapse();
    },
    panelFor,
  };
  const other = view && differentMethod(snapshot.state, view, options);
  const [only] = methods;

  function body() {
    if (!view) {
      return (
        <p role="status" className="text-caption text-secondary">
          {message("payment.loading.label")}
        </p>
      );
    }
    if (methods.length === 0 && saved.length === 0) {
      return <p className="text-base text-secondary">{message("payment.empty")}</p>;
    }
    // One method and no saved card: no picker, only the method's heading over its form.
    if (only && methods.length === 1 && saved.length === 0) {
      return (
        <div className="flex flex-col gap-stack">
          <h3 className="m-0 text-base font-medium text-primary">
            {message("payment.method.single.heading", { method: methodLabel(message, only.type) })}
          </h3>
          {selected && panelFor(only)}
        </div>
      );
    }
    if (layout === "list") {
      return (
        <ListLayout
          {...layoutProps}
          saved={saved}
          selectedSavedId={selectedSavedId}
          onSelectSaved={({ id }) => {
            model.dispatch({ type: "select.saved", id });
          }}
          savedRow={(row) => (
            <SavedRow
              model={model}
              cvcRef={cvcRef}
              saved={row}
              isSelected={row.id === selectedSavedId}
              isDisabled={isDisabled}
            />
          )}
        />
      );
    }
    const isTabsHidden = layout === "tabs" && effective.kind === "saved";
    return (
      <>
        {saved.length > 0 && (
          <SavedGroup
            model={model}
            cvcRef={cvcRef}
            saved={saved}
            selectedId={selectedSavedId}
            isDisabled={isDisabled}
          />
        )}
        {/* A tablist always has a selected tab, so while a saved card is the selection the tabs give way to this. */}
        {isTabsHidden && other && (
          <Button
            data-part="button"
            isDisabled={isDisabled}
            onPress={() => {
              model.dispatch({ type: "select.method", method: other });
            }}
            className="cursor-pointer self-start text-base text-link underline data-[focus-visible]:outline-2 data-[focus-visible]:outline-offset-1 data-[focus-visible]:outline-focus-ring"
          >
            {message("payment.saved.other")}
          </Button>
        )}
        {!isTabsHidden && methods.length > 0 && layout === "tabs" && (
          <TabsLayout {...layoutProps} />
        )}
        {layout === "accordion" && methods.length > 0 && <AccordionLayout {...layoutProps} />}
      </>
    );
  }

  return (
    <div className="@container">
      {/* While the strip loads the divider only holds its room, so the form does not move when the wallets appear. */}
      {strip !== undefined && strip.state !== "none" && (
        <div
          data-part="divider"
          aria-hidden="true"
          className={`mb-stack flex items-center gap-stack text-caption text-secondary before:h-px before:flex-1 before:bg-current before:opacity-30 before:content-[''] after:h-px after:flex-1 after:bg-current after:opacity-30 after:content-[''] ${strip.state === "pending" ? "invisible" : ""}`}
        >
          {message("payment.divider.or")}
        </div>
      )}
      <fieldset
        ref={root}
        className="m-0 flex min-w-0 flex-col gap-stack border-0 p-0"
        data-part="container"
        aria-readonly={options.readOnly === true ? true : undefined}
      >
        <legend className="sr-only">{message("payment.group.label")}</legend>
        {body()}
        {issue !== undefined && (
          <p className="text-caption text-error" data-part="error-text">
            {message(issue === "select" ? "payment.select.required" : "payment.errors.summary")}
          </p>
        )}
        <Consent model={model} snapshot={snapshot} isDisabled={isDisabled} />
      </fieldset>
    </div>
  );
}
