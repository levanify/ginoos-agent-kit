/** OpenAPI as programs know it: the actions, and the bytes that go in and out. */
import type { ApiOptions } from "@miso-agent-stack/product/effect";
import { fileRoutes } from "./files.ts";
import { version } from "./product.ts";

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;
const within = (value: unknown, ...path: string[]): unknown =>
  path.reduce((at, key) => (isObject(at) ? at[key] : undefined), value);

const files = () => {
  const paths: Record<string, Record<string, object>> = {};
  for (const { method, path, scope, spec } of fileRoutes) {
    const address = path.replace(/:(\w+)/g, "{$1}");
    paths[address] = {
      ...paths[address],
      [method.toLowerCase()]: { ...spec, "x-agent-scope": scope },
    };
  }
  return paths;
};
/** Paths that both have, such as the media of a project, keep the operations of each. */
const joined = (paths: unknown) => {
  const all = isObject(paths) ? { ...paths } : {};
  for (const [path, operations] of Object.entries(files())) {
    const known = all[path];
    all[path] = { ...(isObject(known) ? known : {}), ...operations };
  }
  return all;
};

export const openApiOptions = (origin: string): ApiOptions => ({
  ...{ title: "Agent Video", version, server: `${origin}/v1` },
  operation: ({ requestBody, ...made }) => {
    const required = within(requestBody, "content", "application/json", "schema", "required");
    return {
      ...made,
      ...(isObject(requestBody) && {
        requestBody: { required: Array.isArray(required) && required.length > 0, ...requestBody },
      }),
      responses: { 200: { description: "Success" }, default: { description: "Request refused" } },
    };
  },
  document: ({ paths, ...made }) => ({ ...made, paths: joined(paths) }),
});
