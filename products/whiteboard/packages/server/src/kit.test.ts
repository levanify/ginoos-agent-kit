import { fileURLToPath } from "node:url";
import { board as boardType, jsonSchema } from "@agent-whiteboard/engine";
import { checkContract } from "@miso-agent-stack/product/check";
import { afterAll, expect, test } from "vitest";
import { actions } from "./actions/index.ts";
import { crew, mcp, said } from "./crew.ts";
import { refusals } from "./data/refusals.ts";
import { opened } from "./opened.testing.ts";

const origin = "http://localhost:4400",
  { people, join } = crew(origin),
  { app, close } = await opened({ origin, people });
afterAll(close);
const agent = mcp(app, people.allow(join("ann").id));

test("what is released stays as Miso Agent Stack and open chats know it", async () => {
  const { tools } = await agent.ask("tools/list"),
    { resources } = await agent.ask("resources/list");
  checkContract(fileURLToPath(new URL("../kit-contract.json", import.meta.url)), {
    tools,
    resources,
  });
});

/** The fields of an input, with * after each that has to be there. */
const fieldsOf = ({ properties = {}, required = [] }: Fields): string =>
  Object.keys(properties)
    .map((name) => (required.includes(name) ? `${name}*` : name))
    .toSorted()
    .join(", ");
interface Fields {
  readonly properties?: object;
  readonly required?: readonly string[];
}
interface Operation {
  readonly operationId: string;
  readonly parameters?: readonly { readonly name: string; readonly required?: boolean }[];
  readonly requestBody?: {
    readonly content: { readonly "application/json": { readonly schema: Fields } };
  };
}
test("released agents and programs find each tool, address, field, edit and error code that they know", async () => {
  const { tools } = await agent.ask("tools/list"),
    api = await said(await app.request("/v1/openapi.json"));
  const programs = Object.entries<Record<string, Operation>>(api.paths).flatMap(([path, methods]) =>
    Object.entries(methods).map(([method, { operationId, parameters = [], requestBody }]) => {
      const sent = parameters.map(({ name, required }) => (required ? `${name}*` : name)),
        body = fieldsOf(requestBody?.content["application/json"].schema ?? {});
      return `${method.toUpperCase()} ${path} ${operationId}: ${sent.toSorted().join(", ")} | ${body}`;
    }),
  );
  expect({
    tools: tools
      .map(
        ({ name, inputSchema }: { name: string; inputSchema: Fields }) =>
          `${name}: ${fieldsOf(inputSchema)}`,
      )
      .toSorted(),
    programs: programs.toSorted(),
    refusals: refusals
      .map((One) => new One({ message: "" }))
      .map(({ code, status }) => `${code} ${status}`)
      .toSorted(),
    edits: boardType.edits
      .map(({ name, input }) => `${name}: ${fieldsOf(jsonSchema(input, "input"))}`)
      .toSorted(),
  }).toMatchSnapshot();
});

test("what Miso Agent Stack offers sends nobody to a tool that it leaves out", async () => {
  const inputs = boardType.edits.map(({ name }) => agent.call("list_edits", { names: [name] }));
  const texts = [
    ...actions
      .filter(({ kit }) => kit !== false)
      .map(({ description, input }) => description + JSON.stringify(jsonSchema(input, "input"))),
    ...(await Promise.all(inputs)).map((reply) => JSON.stringify(reply)),
  ];
  const missing = actions.filter(
    ({ name, kit }) =>
      kit === false && texts.some((text) => new RegExp(`\\b${name}\\b`).test(text)),
  );
  expect(missing.map(({ name }) => name).toSorted()).toEqual([
    // Only a side note of cropping a picture.
    "remove_hidden_part",
  ]);
});
