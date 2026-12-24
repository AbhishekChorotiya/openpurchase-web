// The id a layout gives a row or a tab: the selection key as text, so a saved card and a method can never share one.
import type { SelectionKey } from "../../shared/protocol/messages/sibling/controller-payment.js";

export const selectionId = (key: SelectionKey): string => JSON.stringify(key);
