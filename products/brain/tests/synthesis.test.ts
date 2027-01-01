import { readFile } from "node:fs/promises";
import { must } from "@agent-kit/testing";
import { expect, it } from "vitest";
import { available, Book, type Task } from "../evals/synthesis/case.js";
import { Review, score } from "../evals/synthesis/grading.js";
import { portfolio } from "../evals/synthesis/portfolio.js";

const task: Task = {
  id: "risk",
  question: "Why?",
  searches: ["risk"],
  points: [
    { id: "mix", criterion: "corroborate", needs: [["D001", "D002"], ["D003"]], weight: 3 },
    { id: "proposal", criterion: "propose", needs: [["D004"]], weight: 1 },
  ],
};
const answer = "A risk [D002] [D003]. Stop [D004].";
const review = Review.parse({
  reviewer: "A",
  fatalErrors: [],
  marks: [
    { id: "mix", grade: 2, quote: "A risk", citations: ["D002", "D003"], reason: "supported" },
    { id: "proposal", grade: 1, quote: "Stop", citations: ["D004"], reason: "no owner" },
  ],
});
const all = ["D001", "D002", "D003", "D004"];

it("requires distinct evidence groups and does not count repeats twice", () => {
  expect(available(task, ["D001", "D002", "D002"])).toEqual({
    ready: [],
    sources: 2,
    availableWeight: 0,
    evidenceCoverage: 37.5,
  });
  expect(available(task, ["D002", "D003"]).availableWeight).toBe(75);
});

it("requires a complete supported review, with a separate block on material errors", () => {
  expect(score(task, answer, review, all).score).toBe(87.5);
  expect(score(task, answer, { ...review, fatalErrors: ["invented loss"] }, all).score).toBe(0);
  expect(score(task, answer + " [D999]", review, all).blocked).toBe(true);
  expect(() => score(task, answer, review, ["D002"])).toThrow();
  expect(() => score(task, "Omitted.", review, all)).toThrow();
  expect(() => score(task, answer, { ...review, marks: review.marks.slice(1) }, all)).toThrow();
  const partial = structuredClone(review);
  must(partial.marks[0]).citations = ["D002"];
  expect(score(task, answer, partial, all)).toMatchObject({
    content: 87.5,
    grounded: 12.5,
    missing: ["mix"],
  });
});

it("provides two different portfolios and complete, resolvable rubrics", () => {
  const dev = Book.parse(portfolio("dev")),
    test = Book.parse(portfolio("test"));
  expect(dev.sources.length).toBe(55);
  expect(dev.tasks.length).toBe(5);
  expect(must(must(dev.tasks[0]).points.find((p) => p.id === "ranking")).criterion).toContain(
    "concentration 22m",
  );
  expect(must(must(test.tasks[0]).points.find((p) => p.id === "ranking")).criterion).toContain(
    "integration 20m",
  );
  for (const t of [...dev.tasks, ...test.tasks])
    expect(t.points.reduce((s, p) => s + p.weight, 0)).toBe(100);
  expect(
    Book.safeParse({ ...dev, sources: dev.sources.filter((s) => s.id !== "D001") }).success,
  ).toBe(false);
});

it("reconciles the worked memo against the original signed vote, decision and cash records", async () => {
  const memo = await readFile(new URL("../evals/synthesis/example.md", import.meta.url), "utf8");
  const book = portfolio("dev");
  const docs = new Map(book.sources.map((s) => [s.id, s]));
  const totals = [0, 0, 0, 0],
    waived = new Map<string, number>();
  const seen = new Set<string>();
  for (const line of memo.split("\n").filter((s) => s.startsWith("| ") && s.includes("[D"))) {
    const [, project, risk, exception, plan, cash, gap, loss, refs] = line
      .split("|")
      .map((x) => x.trim());
    const [warning, vote, exit] = [...must(refs).matchAll(/\[(D\d+)\]/g)].map((m) =>
      must(docs.get(must(m[1]))),
    );
    expect(must(warning).title).toBe(project + " diligence");
    expect(must(vote).title).toBe(project + " signed vote");
    expect(must(vote).text.includes("waived")).toBe(exception === "Yes");
    expect(must(vote).text).toContain("USD " + plan + "m");
    expect(must(docs.get("D001")).text).toContain(
      project + " = " + must(exit).title.replace(" settlement", ""),
    );
    expect(must(exit).text).toContain("USD " + cash + "m");
    expect(Number(gap)).toBe(Math.max(0, Number(plan) - Number(cash)));
    expect(Number(loss)).toBe(Math.max(0, 10 - Number(cash)));
    [plan, cash, gap, loss].forEach((v, i) => {
      totals[i] = must(totals[i]) + Number(v);
    });
    if (exception === "Yes") waived.set(must(risk), (waived.get(must(risk)) ?? 0) + Number(gap));
    seen.add(must(project));
  }
  expect(seen.size).toBe(12);
  expect(totals).toEqual([199, 161, 51, 10]);
  expect(Object.fromEntries(waived)).toEqual({ Customer: 22, Systems: 11, Currency: 3 });
});
