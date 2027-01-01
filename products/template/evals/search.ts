/** `pnpm bench`: does search find the note that somebody means? Made-up titles, always the same, and no model. */
import { writeFileSync } from "node:fs";
import { pretendPeople } from "@agent-access/client/effect/testing";
import { openProduct } from "../scripts/open.ts";
import { projectAt } from "../src/product.ts";

const TOPICS = [
  "Budget",
  "Hiring plan",
  "Weekly review",
  "Launch checklist",
  "Travel rules",
  "Customer feedback",
];
const PLACES = [
  "Berlin",
  "Singapore",
  "Malmö",
  "Nairobi",
  "São Paulo",
  "Osaka",
  "Bogotá",
  "Tallinn",
];
const YEARS = ["2024", "2025", "2026"];
/** The ways in which people ask for the same title. */
const ASKED = {
  "words that stand together": (topic: string, place: string) =>
    `${topic} for ${place}`.toLowerCase(),
  "the start of a word": (topic: string, place: string) => `${topic} for ${place.slice(0, 4)}`,
  "capitals and no accents": (topic: string, place: string) =>
    `${topic} for ${place}`.normalize("NFD").replace(/\p{M}/gu, "").toUpperCase(),
  "words that stand apart": (topic: string, place: string) => `${topic} ${place}`,
  "another order": (topic: string, place: string) => `${place} ${topic}`,
  "a wrong letter": (topic: string, place: string) => `${topic} for ${place.slice(0, -1)}x`,
};

const origin = "http://localhost";
const people = pretendPeople(projectAt(origin));
const { request, close } = await openProduct(origin, people.layer);
const organization = people.organization("Studio");
const token = people.allow(people.person("Alice", organization).id, { organization });
const headers = { authorization: `Bearer ${token}` };

const titles = TOPICS.flatMap((topic) =>
  PLACES.map((place, at) => ({ topic, place, year: YEARS[at % YEARS.length] ?? "" })),
);
for (const { topic, place, year } of titles) {
  const body = JSON.stringify({ title: `${topic} for ${place} in ${year}` });
  await request("/v1/notes", { method: "POST", headers, body });
}
const cases = [];
for (const [at, { topic, place, year }] of titles.entries())
  for (const [group, ask] of Object.entries(ASKED)) {
    const title = `${topic} for ${place} in ${year}`;
    const text = ask(topic, place);
    const answer = await request(`/v1/notes?${new URLSearchParams({ text })}`, { headers });
    const { notes }: { notes: { title: string }[] } = await answer.json();
    const found = notes.slice(0, 5).some((note) => note.title === title) ? 1 : 0;
    // Every fifth title is held back: it counts, and its name is never shown.
    cases.push({
      id: `${group}: ${text}`,
      group,
      from: title,
      values: { found },
      ...(at % 5 === 0 && { held: true }),
    });
  }
await close();

const { BENCH_OUT = "/dev/stdout", BENCH_VERSION = "", BENCH_MACHINE = "" } = process.env;
writeFileSync(
  BENCH_OUT,
  JSON.stringify({
    benchmark: "search",
    form: "synthetic",
    question: "Is the note that somebody means among the first five?",
    data: { source: "evals/search.ts", version: "2", licence: "Apache-2.0" },
    subject: { name: "notes", version: BENCH_VERSION },
    run: {
      command: "pnpm bench",
      machine: BENCH_MACHINE,
      at: new Date().toISOString(),
      model: null,
    },
    main: "found",
    metrics: { found: { unit: "share", better: "higher" } },
    cases,
  }),
);
