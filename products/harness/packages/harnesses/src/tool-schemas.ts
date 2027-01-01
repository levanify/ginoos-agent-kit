import { Transform, type TransformCallback } from "node:stream";
import { StringDecoder } from "node:string_decoder";
import { TooLong } from "./errors.ts";
import { jsonIn } from "./shapes.ts";

/** Any object of JSON that an MCP server may send. */
type Fields = Readonly<Record<string, unknown>>;
const isObject = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const MAX_LIST = 32 * 1024 * 1024;
const tooLong = () => new TooLong({ message: "The MCP server's answer is too long." });

/**
 * Rewrites the tool lists in an MCP server's answers so that every harness can read them.
 * Antigravity gives up on the whole turn when any tool has a schema like `"type": ["string",
 * "null"]`. Everything else passes through unchanged and without delay.
 */
export function readableToolLists(contentType: string | undefined): Transform | undefined {
  if (contentType?.includes("text/event-stream")) return new EventLines();
  if (contentType?.includes("json")) return new WholeBody();
  return undefined;
}

class WholeBody extends Transform {
  #chunks: Buffer[] = [];
  #size = 0;
  override _transform(chunk: Buffer, _: BufferEncoding, done: TransformCallback): void {
    this.#chunks.push(chunk);
    this.#size += chunk.length;
    done(this.#size > MAX_LIST ? tooLong() : null);
  }
  override _flush(done: TransformCallback): void {
    done(null, rewrite(Buffer.concat(this.#chunks).toString("utf8")));
  }
}

class EventLines extends Transform {
  readonly #decoder = new StringDecoder("utf8");
  #rest = "";
  override _transform(chunk: Buffer, _: BufferEncoding, done: TransformCallback): void {
    const lines = (this.#rest + this.#decoder.write(chunk)).split("\n");
    this.#rest = lines.pop() ?? "";
    for (const line of lines) this.push(`${this.#line(line)}\n`);
    done(this.#rest.length > MAX_LIST ? tooLong() : null);
  }
  override _flush(done: TransformCallback): void {
    done(null, this.#line(this.#rest));
  }
  #line(line: string): string {
    const [, field, data] = /^(data: ?)(.*)$/s.exec(line) ?? [];
    return data === undefined ? line : field + rewrite(data);
  }
}

function rewrite(text: string): string {
  if (!text.includes('"inputSchema"')) return text;
  const message = jsonIn(text);
  if (!isObject(message) || !isObject(message.result)) return text;
  const { result } = message;
  if (!Array.isArray(result.tools)) return text;
  const tools = result.tools.map((tool: unknown) =>
    isObject(tool) ? { ...tool, inputSchema: singleTypes(tool.inputSchema) } : tool,
  );
  return JSON.stringify({ ...message, result: { ...result, tools } });
}

/** Keywords whose value is data, or a map to plain lists, and not a schema. */
const notSchemas = new Set(["const", "default", "dependentRequired", "enum", "examples"]);

/** Keywords whose value maps names to schemas. A name may look like a keyword. */
const byName = new Set([
  "$defs",
  "definitions",
  "dependentSchemas",
  "patternProperties",
  "properties",
]);

/** The same schema with `type: [a, b]` written as `anyOf`. */
export function singleTypes(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map((one: unknown) => singleTypes(one));
  if (!isObject(schema)) return schema;
  const { type, ...rest } = schema;
  const result: Fields = Object.fromEntries(
    Object.entries(rest).map(([key, value]) => {
      if (notSchemas.has(key)) return [key, value];
      if (!byName.has(key) || !isObject(value)) return [key, singleTypes(value)];
      const named = Object.entries(value).map(([name, one]) => [name, singleTypes(one)] as const);
      return [key, Object.fromEntries(named)];
    }),
  );
  if (!Array.isArray(type))
    return "type" in schema ? { type: singleTypes(type), ...result } : result;
  const types: readonly unknown[] = type;
  if (types.length === 1) return { type: types[0], ...result };
  const either = { anyOf: types.map((one) => ({ type: one })) };
  if (!("anyOf" in result)) return { ...result, ...either };
  const all: readonly unknown[] = Array.isArray(result.allOf) ? result.allOf : [];
  return { ...result, allOf: [...all, either] };
}
