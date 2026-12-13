import { elements, showIn } from "./dom.js";

// The methods every secure field has; `update()` takes a per-type patch.
interface MethodTarget {
  update(options: never): void;
  focus(): void;
  blur(): void;
  clear(): void;
}

const targets = new Map<string, MethodTarget>();

export const registerTarget = (type: string, element: MethodTarget): void => {
  targets.set(type, element);
  const option = document.createElement("option");
  option.value = type;
  option.textContent = type;
  elements.elementTarget?.append(option);
};

export const clearTargets = (): void => {
  targets.clear();
  elements.elementTarget?.replaceChildren();
  showIn(elements.elementStatus, "");
};

const run = (name: string, action: (target: MethodTarget) => void): void => {
  const target = targets.get(elements.elementTarget?.value ?? "");
  if (!target) return;
  try {
    action(target);
    showIn(elements.elementStatus, { ok: name });
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    showIn(elements.elementStatus, { error: name, code: typeof code === "string" ? code : "" });
  }
};

// JSON cannot hold `undefined`, so a null value stands for it: the option goes back to its default.
const parsePatch = (text: string): unknown => {
  const parsed: unknown = JSON.parse(text);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return parsed;
  return Object.fromEntries(
    Object.entries(parsed).map(([key, entry]) => [key, entry === null ? undefined : entry]),
  );
};

export const wireElementMethods = (): void => {
  elements.elementUpdate?.addEventListener("click", () => {
    run("update", (target) => {
      target.update(parsePatch(elements.elementPatch?.value ?? "{}") as never);
    });
  });
  elements.elementFocus?.addEventListener("click", () => {
    run("focus", (target) => {
      target.focus();
    });
  });
  elements.elementBlur?.addEventListener("click", () => {
    run("blur", (target) => {
      target.blur();
    });
  });
  elements.elementClear?.addEventListener("click", () => {
    run("clear", (target) => {
      target.clear();
    });
  });
};
