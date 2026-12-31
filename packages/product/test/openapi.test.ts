/** What the document of a product says, next to what the product does. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Context, Effect } from "effect";
import { z } from "zod";
import { describe, product, webHandler } from "../src/effect/index.ts";
import { app, Notes, notes, stored } from "./notes.ts";

const handle = await Effect.runPromiseWith(Context.make(Notes, stored))(webHandler(app));
const ask = (path: string, init: RequestInit = {}) =>
  handle(new Request(`http://x${path}`, { headers: { authorization: "Bearer write" }, ...init }));

test("the document says what a refusal looks like, if asked, and each real one fits", async () => {
  type Schema = Parameters<typeof z.fromJSONSchema>[0];
  type Described = {
    paths: Record<string, Record<string, { responses: { default: { content?: object } } }>>;
  };
  type Code = { code: { anyOf: [{ enum: string[] }] } };
  type Said = { properties: { error: { properties: Code } } };
  const options = { title: "Notes", version: "1", server: "http://x/v1" };
  const schemaOf = (made: object, path: string, method: string) => {
    const { content } = (made as Described).paths[path]?.[method]?.responses.default ?? {};
    return (content as { "application/json": { schema: object } } | undefined)?.["application/json"]
      .schema;
  };
  assert.equal(schemaOf(describe(notes, options), "/notes/{note}", "get"), undefined);
  const made = describe(notes, { ...options, refused: { also: ["signed_out"] } });
  const post = (path: string, body: string, key = "write") =>
    ask(path, { method: "POST", body, headers: { authorization: `Bearer ${key}` } });
  const old = JSON.stringify({ revision: 0, text: "x" });
  const [read, edit] = ["/notes/{note}", "/notes/{note}/edits"];
  const cases: [string, "get" | "post", string, Response][] = [
    [read, "get", "not_found", await ask("/v1/notes/n_2")],
    [read, "get", "invalid", await ask("/v1/notes/odd")],
    [read, "get", "signed_out", await handle(new Request("http://x/v1/notes/n_1"))],
    [edit, "post", "changed_since", await post("/v1/notes/n_1/edits", old)],
    [edit, "post", "not_allowed", await post("/v1/notes/n_1/edits", old, "read")],
    [edit, "post", "too_large", await post("/v1/notes/n_1/edits", "x".repeat(1_001))],
    [edit, "post", "invalid", await post("/v1/notes/n_1/edits", "[1]")],
    ["/break", "get", "internal", await ask("/v1/break")],
  ];
  for (const [path, method, code, answer] of cases) {
    const schema = schemaOf(made, path, method);
    const body = await answer.json();
    assert.equal(body.error.code, code);
    assert.ok(z.fromJSONSchema(schema as Schema).safeParse(body).success, code);
    const { error } = (schema as Said).properties;
    const codes = error.properties.code.anyOf[0].enum;
    assert.ok(codes.includes(code), `${code} is not in ${codes}`);
  }
  // Its own body needs its own schema.
  const own = product({
    ...{ name: "own", version: "1", actions: notes.actions },
    refusals: { json: ({ code }) => ({ problem: code }) },
  });
  assert.throws(() => describe(own, { ...options, refused: {} }), /refused\.body/);
  const body = (codes: readonly string[]) => ({ required: ["problem"], codes });
  const said = schemaOf(describe(own, { ...options, refused: { body } }), read, "get");
  assert.deepEqual(said, {
    required: ["problem"],
    codes: ["internal", "invalid", "not_allowed", "not_found", "unavailable"],
  });
});
