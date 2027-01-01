# The test kit

What the tests of every product need, so that no product writes it again. It works with Node's own test runner and with
Vitest: where a function takes `t`, give it the `t` of the test, and it cleans up at the end.

It is private and only for `devDependencies`: `"@agent-kit/testing": "workspace:*"`. `scripts/borders.ts` refuses it
anywhere else, and no image has it.

## No internet and no settings of this computer

With Node:

```sh
node --import @agent-kit/testing/node --test --test-global-setup=../../packages/testing/src/own-temp.ts "tests/*.test.ts"
```

With Vitest, the whole `vitest.config.ts` of a product. Each group is one `vitest run --project unit`:

```ts
import { tests } from "@agent-kit/testing/vitest";

export default tests({
  unit: ["tests/*.test.ts"],
  browser: { include: ["tests/browser/*.test.ts"], keep: ["PRODUCT_TESTS"] },
});
```

After each test the real clock, the spies and the settings are back. A test may take three minutes, which only ends what hangs.
A test with `.only` fails. A group can have a `globalSetup`, more `setup` files, and more `minutes`.

- Sockets, names and datagrams only reach this computer and the host of `TEST_DATABASE_URL`. Whoever tries another one
  gets `ENETUNREACH`, and the test fails, even if the code hides the error. This also holds in workers and in Node
  programs that a test starts. Programs that are not Node are not blocked.
- Keys, proxies, `GIT_*` and the settings of the product are gone from `process.env`. What a computer needs to work
  stays, and everything that begins with `TEST_`.
- A run has a temporary folder of its own, which is deleted at its end, also with what programs left that were killed.
- `keep: ["PRODUCT_TESTS"]` keeps a setting, and `allow: ["postgres"]` reaches another host. Without the shared setup,
  both are for `guard({ afterEach, afterAll }, { keep, allow })`.
- A test that is about the attempt itself asks `attempted()`, which gives what was tried and lets the test pass.

## What goes wrong outside

```ts
const mail = await misbehaving(t, () => Response.json({ id: 1 }));
mail.next("cut", 503); // the next two requests
await send(mail.origin);
assert.deepEqual(mail.asked, ["POST /send", "POST /send", "POST /send"]);
```

`FAULTS` has all it can do: no answer, half an answer, a dropped connection, something that is not HTTP, a page to sign
in, and 400 to 504. With `cut` and `half` it has done its work before the connection drops.

## All of it

| From | What | For |
| --- | --- | --- |
| `.` | `guard`, `attempted`, `cleanEnvironment` | no internet, no settings |
| | `listening`, `misbehaving`, `FAULTS` | a server of the test, and one that does everything wrong |
| | `pretendStorage` | S3 |
| | `pooled` | a pooler in transaction mode in front of Postgres |
| | `freePort`, `until`, `atEnd`, `must` | ports, waiting for something, cleaning up in the right order, a value that has to be there |
| `./vitest` | `tests` | the setup of Vitest |
| `./own-temp` | for `globalSetup` of a runner | a temporary folder for one run |
| `./effect` | `heard` | a log that fails the test when a job failed in the background and the test did not expect it |
| | `sweep` | stops an action at each of its steps, does it again, and checks what is there |
| `./browser` | `openBrowser`, `openTab` | a page that fails the test when its script fails or it asks for the internet |
| `@agent-kit/database/testing` | `testDatabase`, `failOnce` | a fresh database, and one whose connection breaks at a statement |
| `@agent-kit/database/effect/testing` | `testLayer`, `jobsDone` | the same as a layer, and a sign that all jobs are done |

## Stopped anywhere

```ts
const { rounds } = await run(
  sweep({
    start: Effect.sync(() => crypto.randomUUID()),
    work: (id) => notes.add({ id, text: "hello" }),
    check: (id) => Effect.map(notes.withId(id), (found) => assert.equal(found.length, 1)),
  }),
);
```

It first counts the steps of `work`. Then it stops the work before every step, and during each wait, calls it a second
time with the same ID, and runs `check`. `most` limits the rounds: all waits come first, and the others are spread.
