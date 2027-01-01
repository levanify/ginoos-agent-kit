import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import * as effects from "../src/effect.ts";
import * as client from "../src/index.ts";

it("the catalogue names everything that a product can call", () => {
  const root = new URL("../../../", import.meta.url);
  const { functions, ...others } = JSON.parse(
    readFileSync(new URL("catalogue.json", root), "utf8"),
  );
  const parser = client.docParser({ url: "http://service" });
  const offered = [
    ...Object.keys(client).map((name) => ` ${name}`),
    ...Object.keys(parser).map((name) => ` docParser().${name}`),
    ...Object.keys(effects).map((name) => `/effect ${name}`),
    "/effect DocParser.layer",
    "/effect DocParser.make",
  ];
  expect(Object.keys(functions).sort()).toEqual(
    offered.map((name) => `@agent-doc-parser/client${name}`).sort(),
  );
  // What the service answers over HTTP is Docling's, and a product reaches it through the client only.
  expect(others).toEqual({});
});
