// @vitest-environment node
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { OpResourceHints, type OpResourceHintsProps } from "./op-resource-hints.js";

function render(props: OpResourceHintsProps = {}): string {
  return renderToString(
    <html>
      <head />
      <body>
        <OpResourceHints {...props} />
      </body>
    </html>,
  );
}

const headOf = (html: string): string => /<head>(.*)<\/head>/s.exec(html)?.[1] ?? "";

describe("OpResourceHints", () => {
  it("renders preconnect and a script preload in the head", () => {
    const head = headOf(
      render({ script: { origin: "https://cdn.example.com/x", version: "1.2.3" } }),
    );
    expect(head).toContain('<link rel="preconnect" href="https://cdn.example.com"');
    expect(head).toContain('rel="preload"');
    expect(head).toContain('as="script"');
    expect(head).toContain('href="https://cdn.example.com/v1.2.3/openpurchase.js"');
    expect(head.match(/crossorigin="anonymous"/gi)).toHaveLength(2);
  });

  it("passes the nonce and the integrity to the preload", () => {
    const head = headOf(
      render({ script: { version: "1.2.3", integrity: "sha384-abc", nonce: "nonce-1" } }),
    );
    expect(head).toContain('nonce="nonce-1"');
    expect(head).toContain('integrity="sha384-abc"');
  });

  it("renders the same markup on every render", () => {
    const props = { script: { version: "1.2.3", nonce: "nonce-1" } };
    expect(render(props)).toBe(render(props));
  });

  it.each<{ readonly name: string; readonly props: OpResourceHintsProps }>([
    { name: "a version that is not exact", props: { script: { version: "latest" } } },
    { name: "integrity without a version", props: { script: { integrity: "sha384-abc" } } },
    {
      name: "an http origin that is not loopback",
      props: { script: { origin: "http://cdn.example.com" } },
    },
    { name: "an origin that is not a URL", props: { script: { origin: "nope" } } },
  ])("renders nothing for $name", ({ props }) => {
    expect(render(props)).not.toContain("<link");
  });
});
