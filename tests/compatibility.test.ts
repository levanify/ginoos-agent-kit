import { test } from "node:test";
import assert from "node:assert/strict";
import { inspect, differences } from "../src/compatibility.ts";
import type { Tool } from "@modelcontextprotocol/sdk/types.js";

const sample: Tool = {
  name: "open",
  inputSchema: { type: "object", properties: { id: { type: "string" } } },
  annotations: { readOnlyHint: true },
  _meta: { kit: { v: 1, reference: ["id"] } },
};
test("a bad snapshot cannot advertise a write as a link or take a reserved callback", () => {
  for (const tool of [
    { ...sample, annotations: {} },
    { ...sample, name: "brain_open" },
    { ...sample, inputSchema: { type: "object" as const } },
    { ...sample, name: "edit", _meta: { kit: { v: 1, panel: true } } },
    {
      ...sample,
      _meta: { kit: { v: 1 }, ui: { resourceUri: "ui://missing/view" } },
    },
  ]) {
    assert.throws(() => inspect("brain", [tool], []));
  }
  assert.throws(() => inspect("brain", [sample, sample], []));
  assert.throws(() => inspect("memory", [sample], []));
});
test("independent releases require a declared version change for a contract change", () => {
  const previous = inspect("brain", [sample], []);
  const changed = {
    ...sample,
    inputSchema: { ...sample.inputSchema, required: ["id"] },
  };
  assert.equal(
    differences(previous, inspect("brain", [changed], [])).length,
    1,
  );
  assert.deepEqual(
    differences(
      previous,
      inspect("brain", [{ ...sample, description: "Updated wording" }], []),
    ),
    [],
  );
  assert.deepEqual(
    differences(
      previous,
      inspect(
        "brain",
        [
          {
            ...changed,
            _meta: { kit: { v: 1, actionVersion: 2, reference: ["id"] } },
          },
        ],
        [],
      ),
    ),
    [],
  );
  assert.equal(differences(previous, {}).length, 1);
});
