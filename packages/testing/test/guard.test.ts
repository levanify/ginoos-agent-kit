/** The guard in both runners. Each runs the tests of `fixtures/tries.ts`, where those that reach out have to fail. */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const here = join(import.meta.dirname, "fixtures");
const env = {
  ...process.env,
  ...{ OPENAI_API_KEY: "secret", PRODUCT_ORIGIN: "https://product.example", GIT_DIR: "/nowhere" },
  ...{ HTTPS_PROXY: "http://127.0.0.1:9", TEST_DATABASE_URL: "postgres://127.0.0.1:1/a" },
};
// A run in a run would report to this one.
const { NODE_TEST_CONTEXT: _, ...alone }: NodeJS.ProcessEnv = env;
const run = (...words: string[]) =>
  new Promise<string>((done) => {
    const options = { cwd: here, env: alone, maxBuffer: 1e8 };
    execFile(process.execPath, words, options, (_error, out, errors) => done(out + errors));
  });

interface Result {
  readonly name: string;
  /** Empty if it went well. */
  readonly why: string;
}
function judge(results: Result[], said: string) {
  assert.equal(results.length, 16, said);
  for (const { name, why } of results)
    if (name.startsWith("good: ")) assert.equal(why, "", name);
    else assert.match(why, /This tried to reach (service\.example|203\.0\.113\.9)[: ]/, name);
}

test("with Node, whoever reaches out fails, also if it hides the error", async () => {
  const said = await run(
    `--import=${join(here, "../../src/node.ts")}`,
    ...["--test", "--test-reporter=tap", "node.ts"],
  );
  const results = said.split(/^(?=(?:not )?ok \d+ - )/m).flatMap((part) => {
    const [, not, name] = /^(not )?ok \d+ - (.*)/.exec(part) ?? [];
    return name === undefined ? [] : [{ name, why: not ? part : "" }];
  });
  judge(results, said);
});

test("with Vitest, whoever reaches out fails, also if it hides the error", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "agent-kit-testing-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const into = join(folder, "out.json");
  const said = await run(
    join(here, "../../node_modules/vitest/vitest.mjs"),
    ...["run", "--config=vitest.config.ts", "--reporter=json", `--outputFile=${into}`],
  );
  const text = await readFile(into, "utf8").catch(() => assert.fail(said));
  const { testResults } = JSON.parse(text) as {
    testResults: { assertionResults: { title: string; failureMessages: string[] }[] }[];
  };
  judge(
    testResults.flatMap(({ assertionResults }) =>
      assertionResults.map(({ title, failureMessages }) => ({
        name: title,
        why: failureMessages.join("\n"),
      })),
    ),
    text,
  );
});
