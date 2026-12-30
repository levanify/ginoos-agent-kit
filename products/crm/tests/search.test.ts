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
