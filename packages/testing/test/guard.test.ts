/** The guard in both runners. Each runs the tests of `fixtures/tries.ts`, where those that reach out have to fail. */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { isThisComputer } from "../src/internet.ts";

const here = join(import.meta.dirname, "fixtures");
const env = {
  ...process.env,
  ...{ OPENAI_API_KEY: "secret", PRODUCT_ORIGIN: "https://product.example", GIT_DIR: "/nowhere" },
  ...{ HTTPS_PROXY: "http://127.0.0.1:9", TEST_DATABASE_URL: "postgres://127.0.0.1:1/a" },
};
// A run in a run would report to this one.
const { NODE_TEST_CONTEXT: _, ...alone }: NodeJS.ProcessEnv = env;
const runIn = (folder: string, temp: string, ...words: string[]) =>
  new Promise<string>((done) => {
    const options = { cwd: folder, env: { ...alone, TMPDIR: temp }, maxBuffer: 1e8 };
    execFile(process.execPath, words, options, (_error, out, errors) => done(out + errors));
  });

const run = (...words: string[]) => runIn(here, tmpdir(), ...words);
/** What each test of Vitest came to. */
async function resultsOf(t: TestContext, folder: string, temp = tmpdir()): Promise<Result[]> {
  const into = await mkdtemp(join(tmpdir(), "agent-kit-testing-"));
  t.after(() => rm(into, { recursive: true, force: true }));
  const file = join(into, "out.json");
  const said = await runIn(
    folder,
    temp,
    join(here, "../../node_modules/vitest/vitest.mjs"),
    ...["run", "--config=vitest.config.ts", "--reporter=json", `--outputFile=${file}`],
  );
  const text = await readFile(file, "utf8").catch(() => assert.fail(said));
  const { testResults } = JSON.parse(text) as {
    testResults: { assertionResults: { title: string; failureMessages: string[] }[] }[];
  };
  return testResults.flatMap(({ assertionResults }) =>
    assertionResults.map(({ title, failureMessages }) => ({
      name: title,
      why: failureMessages.join("\n"),
    })),
  );
}

interface Result {
  readonly name: string;
  /** Empty if it went well. */
  readonly why: string;
}
function judge(results: Result[], said: string) {
  assert.equal(results.length, 18, said);
  for (const { name, why } of results)
    if (name.startsWith("good: ")) assert.equal(why, "", name);
    else
      assert.match(
        why,
        /This tried to reach (service\.example|203\.0\.113\.9|::ffff:cb00:7109)[: ]/,
        name,
      );
}

test("this computer is known however it is written, and nobody else is taken for it", () => {
  const here = [
    ...["localhost", "LocalHost", "app.localhost", "127.0.0.1", "127.9.9.9", "0.0.0.0"],
    ...["127.1", "127.0.1", "0177.0.0.1", "0x7f.1", "0x7f000001", "2130706433", "0"],
    ...["::1", "0:0:0:0:0:0:0:1", "0000::0001", "::", "::1%lo"],
    ...["::ffff:127.0.0.1", "::ffff:7f00:1", "::FFFF:7F00:0001", "0:0:0:0:0:ffff:7f00:1"],
    ...["::ffff:7fff:ffff", "::ffff:0.0.0.0", "::ffff:0:0"],
  ];
  const elsewhere = [
    ...["", "service.example", "localhost.example", "notlocalhost", "127.0.0.1.example", "[::1]"],
    // Names with a dot at the end are asked of a server for names, and so is what is no number.
    ...["localhost.", "127.0.0.1.", "0x", "127.0.0.08", "127.0.0.256", "127..1", "4294967296"],
    ...["126.255.255.255", "128.0.0.1", "0.0.0.1", "1", "1.127", "2147483648", "0x80000000"],
    ...["10.0.0.1", "169.254.169.254", "192.168.0.1", "203.0.113.9"],
    ...["::2", "::1:0", "fe80::1", "fc00::1", "::ffff:8.8.8.8", "::ffff:8000:1", "::ffff:7eff:1"],
    // Older ways to write IPv4 in IPv6, which lead out of this computer.
    ...["::127.0.0.1", "::7f00:1", "::ffff:0:7f00:1", "64:ff9b::7f00:1", "2002:7f00:1::"],
    // Digits of another script. `URL` would read them, and the system would not.
    "１２７.0.0.1",
  ];
  for (const host of here) assert.equal(isThisComputer(host), true, host);
  for (const host of elsewhere) assert.equal(isThisComputer(host), false, host);
});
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
  const results = await resultsOf(t, here);
  judge(results, JSON.stringify(results));
});

test("the setup that products extend has the guard, and leaves nothing for the next test", async (t) => {
  const temp = await mkdtemp(join(tmpdir(), "agent-kit-testing-"));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const results = await resultsOf(t, join(here, "shared"), temp);
  // Node keeps compiled programs there.
  const left = (await readdir(temp)).filter((name) => name !== "node-compile-cache");
  assert.deepEqual(left, []);
  const why = Object.fromEntries(results.map((each) => [each.name, each.why]));
  const names = Object.keys(why);
  assert.equal(names.length, 7, names.join("\n"));
  for (const name of names.filter((each) => each.startsWith("good: ")))
    assert.equal(why[name], "", name);
  assert.match(why["bad: reaches out and hides it"] ?? "", /This tried to reach service\.example/);
  assert.match(why["bad: would switch off all others"] ?? "", /Unexpected \.only/);
});
