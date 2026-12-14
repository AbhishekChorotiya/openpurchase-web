// The display names of the banks a method lists (banks.json, English only): a lazy chunk, loaded when a bank list is shown.
import { useEffect, useState } from "react";

type BankLabels = Readonly<Record<string, string>>;

const NO_LABELS: BankLabels = {};

/** The name of each bank code the catalog knows; a code it does not know is shown as itself. */
export function useBankLabels(): BankLabels {
  const [labels, setLabels] = useState<BankLabels>(NO_LABELS);
  useEffect(() => {
    let isCurrent = true;
    void import("@openpurchase/assets/banks.json").then((loaded) => {
      if (isCurrent) setLabels(loaded.default);
    });
    return () => {
      isCurrent = false;
    };
  }, []);
  return labels;
}

export const bankLabel = (labels: BankLabels, code: string): string =>
  Object.hasOwn(labels, code) ? (labels[code] ?? code) : code;
