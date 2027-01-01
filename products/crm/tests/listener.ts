/** Writes down what a server says, for the tests that compare it with what it said before Effect. */
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

interface Said {
  ask: string;
  status: number;
  headers?: Record<string, string>;
  body: unknown;
}
/** Headers that say something to a caller. */
const HEADERS = ["allow", "www-authenticate", "location", "content-type"];
const UUID = /[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/g;
const MOMENT = /\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z/g;
/** A long text is only told by its length. */
const LONG = /(.{1,3}?)\1{39,}/g;

/** Writes down what a server says. IDs get a name by the order in which they come, and moments of now have none. */
export function listener(url: string) {
  const heard: Said[] = [];
  const names = new Map<string, string>();
  const plain = (text: string) =>
    text
      .replaceAll(url, "http://crm")
      .replaceAll(encodeURIComponent(url), "http%3A%2F%2Fcrm")
      .replace(UUID, (id) => {
        if (id === NEVER) return id;
        const name = names.get(id) ?? `id-${names.size + 1}`;
        names.set(id, name);
        return name;
      })
      .replace(MOMENT, "<now>")
      .replace(/\b[0-9a-f]{64}\b/g, "<token>")
      // The address of a panel follows its page, and the shared part of that changes without this product.
      .replace(/(ui:\/\/[\w-]+\/)[0-9a-f]{16}\.html/g, "$1<page>.html")
      .replace(LONG, (all, part) => `<${part} ${all.length / part.length}x>`);
  const ask = async (
    route: string,
    {
      body,
      headers = {},
      as = "",
    }: {
      body?: unknown;
      headers?: Record<string, string>;
      as?: string;
    } = {},
  ) => {
    const [method = "", path = ""] = route.split(" ");
    const text = typeof body === "string" ? body : JSON.stringify(body);
    const response = await fetch(url + path, {
      method,
      redirect: "manual",
      headers: {
        ...(as && { authorization: `Bearer ${as}` }),
        ...(body !== undefined && { "content-type": "application/json" }),
        ...headers,
      },
      ...(text !== undefined && { body: text }),
    });
    const said = await response.text();
    const isJson = response.headers.get("content-type")?.includes("json");
    const asked = { ...headers };
    const shown = Object.entries(asked).map(([k, v]) => `${k}: ${v}`);
    const value = isJson && said ? JSON.parse(said) : said;
    heard.push({
      ask: plain([route, ...shown, text ?? ""].filter(Boolean).join(" | ")),
      status: response.status,
      headers: Object.fromEntries(
        HEADERS.flatMap((name) => {
          const given = response.headers.get(name);
          return given === null ? [] : [[name, plain(given)]];
        }),
      ),
      body: JSON.parse(plain(JSON.stringify(value))),
    });
    return value;
  };
  return { ask, heard, note: (id: string) => void plain(id) };
}
/** An id that no record has. */
export const NEVER = "99999999-9999-4999-8999-999999999999";

export function same(name: string, heard: Said[]) {
  const file = new URL(`answers/${name}.json`, import.meta.url);
  if (process.env.UPDATE_ANSWERS)
    writeFileSync(file, `${JSON.stringify(heard, null, 1)}\n`);
  assert.ok(existsSync(file), "Run it with UPDATE_ANSWERS=1 first");
  const before: Said[] = JSON.parse(readFileSync(file, "utf8"));
  const by = (all: Said[]) => all.map(({ ask }) => ask);
  assert.deepEqual(by(heard), by(before));
  for (const [i, said] of heard.entries()) assert.deepEqual(said, before[i]);
}

/** Input that does not fit, for each kind of record. */
export const WRONG: Record<string, unknown[]> = {
  companies: [
    {},
    { name: "" },
    { name: "  " },
    { name: 5 },
    { name: null },
    { name: "x".repeat(241) },
    { name: "Lumen", surprise: 1 },
    { name: "Lumen", surprise: 1, other: 2 },
    { name: "Lumen", notes: "x".repeat(16_001) },
    { name: "Lumen", tags: "a" },
    { name: "Lumen", tags: [""] },
    { name: "Lumen", tags: Array.from({ length: 51 }, () => "a") },
    { name: "Lumen", archived: "yes" },
    { name: "Lumen", ownerId: "me" },
    { name: "Lumen", ownerId: NEVER },
    { name: "Lumen", fields: { "1a": "x" } },
    { name: "Lumen", fields: { size: null } },
    { name: "Lumen", fields: { size: "x".repeat(501) } },
    { name: "Lumen", domain: 1, sector: 2 },
    [],
    "text",
    5,
  ],
  people: [
    { name: "Noor", email: "noor" },
    { name: "Noor", email: "" },
    { name: "Noor", email: 5 },
    { name: "Noor", companyId: "x" },
    { name: "Noor", companyId: NEVER },
    { name: "Noor", phone: "1".repeat(501) },
  ],
  deals: [
    { name: "Round" },
    { name: "Round", companyId: NEVER, pipeline: "Other", stage: "Won" },
    { name: "Round", companyId: NEVER, pipeline: "Sales", stage: "Won" },
    {
      name: "Round",
      companyId: "$company",
      pipeline: "Sales",
      stage: "Sourced",
    },
    { name: "Round", companyId: "$company", pipeline: "Sales", stage: "Lost" },
    ...[
      { amount: -1 },
      { amount: 1.5 },
      { amount: "5" },
      { amount: 1e300 },
      { currency: "JPY" },
      { probability: 101 },
      { probability: -1 },
      { closeDate: "2026-02-30" },
      { closeDate: "tomorrow" },
      { roles: [{ personId: "x" }] },
      { roles: [{ personId: NEVER, role: "Buyer" }] },
      { roles: [{ personId: NEVER, role: "Buyer", more: 1 }] },
      { team: [NEVER] },
      { team: ["x", "y", "z", "a", "b", "c"] },
      { team: Array.from({ length: 101 }, () => NEVER) },
    ].map((more) => ({
      ...{ name: "Round", companyId: "$company" },
      ...{ pipeline: "Sales", stage: "Discovery" },
      ...more,
    })),
  ],
  interactions: [
    { name: "Call" },
    { name: "Call", channel: "Fax", occurredAt: "2026-05-01T09:00:00Z" },
    { name: "Call", channel: "Call", occurredAt: "2026-05-01" },
    { name: "Call", channel: "Call", occurredAt: "2026-05-01T09:00:00" },
    ...[
      { direction: "Up" },
      { personIds: [NEVER] },
      { dealIds: [NEVER] },
      { companyIds: "x" },
      { private: 1 },
      { followUp: {} },
      { followUp: { name: "Next", due: "soon" } },
      { followUp: { name: "Next", due: "2026-05-01", private: true } },
      { followUp: { name: "Next", due: "2026-05-01", ownerId: NEVER } },
    ].map((more) => ({
      ...{ name: "Call", channel: "Call", occurredAt: "2026-05-01T09:00:00Z" },
      ...more,
    })),
  ],
  tasks: [
    { name: "Next" },
    { name: "Next", due: "2026-13-01" },
    ...[
      { timeZone: "Mars/Base" },
      { timeZone: "x".repeat(81) },
      { timeZone: 5 },
      { status: "Gone" },
      { priority: "Low" },
      { snoozeUntil: "x" },
      { interactionId: NEVER },
      { interactionId: null },
    ].map((more) => ({ name: "Next", due: "2026-05-01", ...more })),
  ],
};
