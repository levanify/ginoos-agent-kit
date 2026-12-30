/**
 * Does search find the person that somebody means? 2,000 made-up people, and 300 searches as people type them: from
 * memory, in another order, without accents, with a typo, or with the company. It uses only the released server, so
 * `pnpm bench --against v0.2.0` works. No model is called.
 */
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PEOPLE = 2000;
const EACH = 30;
const SEEN = 5;
const { BENCH_OUT, BENCH_VERSION, BENCH_MACHINE } = process.env;
if (!BENCH_OUT) throw Error("Run it with `pnpm bench`");

const firsts =
  "José María Søren Zoë André Renée Björn Chloé Jürgen Inês Łukasz Beyoncé William Robert Elizabeth Katherine Michael James Jennifer Thomas Aisha Omar Priya Arjun Wei Mei Hiroshi Yuki Minh Linh Siti Ahmad Noor Fatima Kwame Amara Olga Dmitri Elena Marco Giulia Pablo Lucía Ingrid Lars Fiona Declan Hannah Samuel Grace".split(
    " ",
  );
const lasts =
  "García Müller Nuñez Sørensen Lefèvre Kovačević Żuk Gonçalves Åberg Dvořák Ibáñez Çelik Smith Johnson Williams Brown Taylor Anderson Clarke Wright Khan Patel Sharma Chen Wang Tan Lim Nguyen Tran Tanaka Suzuki Rahman Abdullah Okafor Mensah Ivanov Petrova Rossi Bianchi Moreau Schneider Fischer Jansen Murphy Kelly Walsh Campbell Stewart Goldberg Silva".split(
    " ",
  );
const firms =
  "Lumen Harbor Cedar Atlas Quartz Meridian Juniper Falcon Orchid Granite Solstice Beacon Willow Summit Delta Aurora Copper Maple Vertex Pioneer".split(
    " ",
  );
const trades =
  "Labs Capital Partners Health Foods Logistics Energy Studio Robotics Bank".split(
    " ",
  );
const nicknames: Record<string, string> = {
  William: "Bill",
  Robert: "Bob",
  Elizabeth: "Liz",
  Katherine: "Kate",
  Michael: "Mike",
  James: "Jim",
  Jennifer: "Jenny",
  Thomas: "Tom",
  Samuel: "Sam",
};

/** The same seed gives the same people and the same searches. */
let seed = 7;
const roll = () => {
  seed = (seed * 48271) % 2147483647;
  return seed / 2147483647;
};
const pick = <T>(list: readonly T[]): T => {
  const one = list[Math.floor(roll() * list.length)];
  if (one === undefined) throw Error("Nothing to pick from");
  return one;
};
/** Letters without a decomposed form are spelled as people type them. */
const plain = (text: string) =>
  text
    .replace(
      /[øłØŁ]/g,
      (letter) => ({ ø: "o", ł: "l", Ø: "O", Ł: "L" })[letter] ?? letter,
    )
    .normalize("NFD")
    .replace(/\p{M}/gu, "");

interface Person {
  first: string;
  last: string;
  email: string;
  firm: string;
}
/** Companies differ in this. With one form only, a search across name and address finds what it should not. */
const addresses = [
  (first: string, last: string) => `${first}.${last}`,
  (first: string, last: string) => `${first.charAt(0)}${last}`,
  (first: string, last: string) => `${last}.${first}`,
  (first: string) => first,
];
const people = Array.from({ length: PEOPLE }, (_, i): Person => {
  const [first, last, firm] = [pick(firsts), pick(lasts), pick(firms)];
  return {
    first,
    last,
    firm: `${firm} ${pick(trades)}`,
    email:
      `${pick(addresses)(plain(first), plain(last))}${i}@${firm}.example`.toLowerCase(),
  };
});
/** One mistake of the kind that fingers make: two letters change places, one is missing or one comes twice. */
const typo = (word: string) => {
  const at = 1 + Math.floor(roll() * (word.length - 2));
  const [before, a, b, after] = [
    word.slice(0, at),
    word.charAt(at),
    word.charAt(at + 1),
    word.slice(at + 2),
  ];
  return pick(
    [
      before + b + a + after,
      before + b + after,
      before + a + a + b + after,
    ].filter((other) => other !== word),
  );
};
const accented = ({ first, last }: Person) =>
  plain(first + last) !== first + last;
type Way = {
  of?: (person: Person) => boolean;
  types: (person: Person) => string;
};
const ways: Record<string, Way> = {
  "whole name": { types: ({ first, last }) => `${first} ${last}` },
  "email address": { types: ({ email }) => email },
  "family name first": { types: ({ first, last }) => `${last} ${first}` },
  "family name, comma": { types: ({ first, last }) => `${last}, ${first}` },
  "without accents": {
    of: accented,
    types: ({ first, last }) => plain(`${first} ${last}`),
  },
  "one typo": { types: ({ first, last }) => `${first} ${typo(last)}` },
  "name and company": {
    types: ({ first, last, firm }) => `${first} ${last} ${firm}`,
  },
  "first name and company": { types: ({ first, firm }) => `${first} ${firm}` },
  "start of both names": {
    of: ({ first, last }) => first.length > 3 && last.length > 3,
    types: ({ first, last }) => `${first.slice(0, 3)} ${last.slice(0, 3)}`,
  },
  nickname: {
    of: ({ first }) => first in nicknames,
    types: ({ first, last }) => `${nicknames[first]} ${last}`,
  },
};

const freePort = () =>
  new Promise<number>((resolve) => {
    const probe = createServer().listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as AddressInfo;
      probe.close(() => resolve(port));
    });
  });
const folder = mkdtempSync(join(tmpdir(), "crm-bench-"));
const port = await freePort();
const token = "only-for-this-benchmark-0123456789abcdef";
const server = spawn(process.execPath, ["dist/src/server.js"], {
  env: {
    PATH: process.env.PATH,
    PORT: `${port}`,
    CRM_TOKEN: token,
    CRM_DB: join(folder, "crm.sqlite"),
  },
  stdio: ["ignore", "pipe", "inherit"],
});
try {
  await new Promise<void>((resolve, reject) => {
    server.stdout.once("data", () => resolve());
    server.once("exit", (code) =>
      reject(Error(`The server ended with ${code}`)),
    );
  });
  const ask = async (path: string, data?: object): Promise<unknown> => {
    const answer = await fetch(`http://127.0.0.1:${port}/v1/${path}`, {
      headers: {
        authorization: `Bearer ${token}`,
        ...(data && {
          "content-type": "application/json",
          "idempotency-key": crypto.randomUUID(),
        }),
      },
      ...(data && { method: "POST", body: JSON.stringify(data) }),
    });
    if (!answer.ok)
      throw Error(
        `${path.split("?")[0]} answered ${answer.status}: ${await answer.text()}`,
      );
    return answer.json();
  };
  for (let at = 0; at < PEOPLE; at += 1000) {
    const rows = people
      .slice(at, at + 1000)
      .map(
        ({ first, last, email, firm }) => `${first} ${last},${email},${firm}`,
      );
    const { added } = (await ask("import", {
      csv: ["name,email,company", ...rows].join("\n"),
      commit: true,
    })) as { added: number };
    if (added !== rows.length)
      throw Error(`Only ${added} of ${rows.length} people were added`);
  }
  const cases = [];
  for (const [group, { of, types }] of Object.entries(ways)) {
    const candidates = of ? people.filter(of) : people;
    for (let i = 0; i < EACH; i++) {
      const person = pick(candidates);
      const typed = types(person);
      const query = new URLSearchParams({ q: typed, limit: `${SEEN}` });
      const start = performance.now();
      const { items } = (await ask(`people?${query}`)) as {
        items: { email: string }[];
      };
      const ms = performance.now() - start;
      const place = items.findIndex(({ email }) => email === person.email);
      cases.push({
        id: `${group}: ${typed} (${i})`,
        group,
        ...(i % 3 === 0 && { held: true }),
        values: {
          found: place === -1 ? 0 : 1,
          first: place === 0 ? 1 : 0,
          ms: Number(ms.toFixed(2)),
        },
      });
    }
  }
  const result = {
    benchmark: "find",
    form: "synthetic",
    question: "Does search find the person that somebody means?",
    data: {
      source: "evals/find.ts",
      version: "1, seed 7",
      licence: "Apache-2.0",
    },
    subject: { name: "agent-crm-sdk", version: BENCH_VERSION },
    run: {
      command: "pnpm bench",
      machine: BENCH_MACHINE,
      at: new Date().toISOString(),
      model: null,
    },
    metrics: {
      found: { unit: "share", better: "higher" },
      first: { unit: "share", better: "higher" },
      ms: { unit: "ms", better: "lower" },
    },
    main: "found",
    cases,
  };
  writeFileSync(BENCH_OUT, JSON.stringify(result));
} finally {
  server.kill();
  rmSync(folder, { recursive: true, force: true });
}
