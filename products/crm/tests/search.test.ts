/** Agents and people type a name as they can, and still have to find who it is. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { organizations } from "./crew.ts";

/** A name, how somebody types it, and a word that is close but another one. */
const names: [name: string, typed: string[], other: string][] = [
  ["José García", ["Jose", "jose garcia", "JOSÉ", "Jose\u0301"], "Josa"],
  ["Jose Lopez", ["José", "LÓPEZ"], "Lopaz"],
  ["Nguyễn Văn Đức", ["Nguyen Van Duc", "nguyễn"], "Nguyan"],
  ["Łukasz Żółć", ["Lukasz Zolc"], "Lukosz"],
  ["Søren Ærø", ["Soren Aero"], "Saren"],
  ["Jürgen Straße", ["jurgen strasse", "STRASSE", "STRAẞE"], "strase"],
  ["İpek Işık", ["ipek isik"], "ipak"],
  ["Þóra Guðrún", ["Thora Gudrun"], "Thura"],
  ["Νικόστρατος", ["ΝΙΚΟΣ", "νικοστρατος"], "νικοτ"],
  ["Алёна Королёва", ["Алена", "КОРОЛЕВА"], "Алина"],
  ["أحمد", ["احمد"], "احمر"],
  ["שָׁלוֹם", ["שלום"], "שלון"],
  ["ガブリエル", ["ガブ", "ｶﾞﾌﾞ"], "カブ"],
  ["김가영", ["김가", "김가영".normalize("NFD")], "김각"],
  ["किरण", ["किरण"], "करण"],
  ["王小明", ["小明"], "小月"],
  ["Ｊｏｓｅｐｈ", ["joseph"], "josaph"],
];

for (const kind of ["people", "companies"] as const)
  test(`an agent finds ${kind} whatever accents, case or form it types`, async (t) => {
    const { access, agent } = await organizations(t);
    const team = access.organization("Team");
    const alex = agent(access.person("Alex", team), team);
    const find = async (q: string): Promise<string[]> => {
      const reply = await alex.call("crm_search", { kind, q });
      const items: { name: string }[] = reply.structuredContent?.value.items;
      return items.map(({ name }) => name);
    };
    for (const [name] of names) await alex.api.create(kind, { name });
    const missed: string[] = [];
    for (const [name, typed, other] of names) {
      for (const q of [name, ...typed])
        if (!(await find(q)).includes(name)) missed.push(`${q} for ${name}`);
      assert.ok(!(await find(other)).includes(name), `${other} is not ${name}`);
    }
    assert.deepEqual(missed, []);
  });

test("an agent finds a record by words from any of its fields, in any order", async (t) => {
  const { access, agent } = await organizations(t);
  const team = access.organization("Team");
  const alex = agent(access.person("Alex", team), team);
  const { api } = alex;
  const { id: lumen } = await api.create("companies", {
    name: "Lumen Énergie",
    domain: "lumen.example",
  });
  const { id: other } = await api.create("companies", { name: "Arcadia" });
  await api.create("people", {
    name: "José García",
    email: "jose.garcia+work@lumen.example",
    companyId: lumen,
  });
  await api.create("people", { name: "José Pérez", companyId: other });
  const deal = { pipeline: "Sales", stage: "Discovery" } as const;
  await api.create("deals", { ...deal, name: "Renewal", companyId: lumen });
  await api.create("deals", { ...deal, name: "Renewal", companyId: other });
  await api.create("companies", { name: "Norte", notes: "Partner of Lumen" });

  const total = async (kind: string, q: string) => {
    const reply = await alex.call("crm_search", { kind, q });
    return reply.structuredContent?.value.total;
  };
  const wanted: [kind: string, q: string, total: number][] = [
    ["people", "García José", 1],
    ["people", "garcia, jose", 1],
    ["people", "  jose   gar ", 1],
    ["people", "Jose Lumen", 1],
    ["people", "energie garcia", 1],
    ["people", "jose.garcia+work@lumen.example", 1],
    ["people", "Jose", 2],
    // Every word has to be there.
    ["people", "Garcia Arcadia", 0],
    ["people", "Jose Garcia Pérez", 0],
    ["people", " , ", 2],
    ["companies", "energie lumen", 1],
    ["companies", "lumen partner", 1],
    ["deals", "lumen renewal", 1],
    ["deals", "renewal", 2],
  ];
  const found = await Promise.all(
    wanted.map(async ([kind, q]) => [kind, q, await total(kind, q)]),
  );
  assert.deepEqual(found, wanted);
});

test("the best match comes first: the whole name, then words of the name, then the rest", async (t) => {
  const { access, agent } = await organizations(t);
  const team = access.organization("Team");
  const alex = agent(access.person("Alex", team), team);
  for (const [name, notes] of [
    ["Ana Lima", ""],
    ["Lima Ana Maria", ""],
    ["Rui Costa", "Met through Ana Lima"],
    ["Ána Líma", ""],
  ] as const)
    await alex.api.create("people", { name, notes });
  const names = async (args: object) => {
    const reply = await alex.call("crm_search", { kind: "people", ...args });
    const items: { name: string }[] = reply.structuredContent?.value.items;
    return items.map(({ name }) => name);
  };
  const best = ["Ána Líma", "Ana Lima", "Lima Ana Maria", "Rui Costa"];
  assert.deepEqual(await names({ q: "ana lima" }), best);
  // Pages follow the same order.
  assert.deepEqual(
    await names({ q: "ana lima", limit: 2, offset: 1 }),
    best.slice(1, 3),
  );
  // Without words the newest comes first, as before.
  assert.equal((await names({}))[0], "Ána Líma");
  assert.equal((await names({}))[1], "Rui Costa");
});
