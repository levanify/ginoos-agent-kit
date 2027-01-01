# The test kit

What the tests of every product need, so that no product writes it again. It works with Node's own test runner and with
Vitest: where a function takes `t`, give it the `t` of the test, and it cleans up at the end.

It is private and only for `devDependencies`: `"@agent-kit/testing": "workspace:*"`. `scripts/borders.ts` refuses it
anywhere else, and no image has it.

## No internet and no settings of this computer

With Node:

```sh
node --import @agent-kit/testing/node --test "tests/*.test.ts"
```

With Vitest, a file that `setupFiles` names:

```ts
import { guard } from "@agent-kit/testing";
import { afterAll, afterEach } from "vitest";

guard({ afterEach, afterAll });
```

- Sockets, names and datagrams only reach this computer and the host of `TEST_DATABASE_URL`. Whoever tries another one
  gets `ENETUNREACH`, and the test fails, even if the code hides the error. This also holds in workers and in Node
  programs that a test starts. Programs that are not Node are not blocked.
- Keys, proxies, `GIT_*` and the settings of the product are gone from `process.env`. What a computer needs to work
  stays, and everything that begins with `TEST_`.
- `guard(hooks, { keep: ["PRODUCT_TESTS"], allow: ["postgres"] })` keeps a setting, and reaches another host.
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

## Answers of a real service

A pretend service answers as somebody thought that the real one would. `recorded` keeps what the real one said:

```ts
const file = new URL("recorded/send.json", import.meta.url);
const key = process.env.TEST_MAIL_KEY;
await recorded(t, { of: "https://api.mail.example", file, secrets: [key] }, async (origin) => {
  assert.equal(await send({ origin, key: key ?? "pretend-key" }), "sent");
});
```

- `TEST_RECORD=1 TEST_MAIL_KEY=… node --test tests/mail.test.ts` asks the real service, and writes the file only when the
  test has passed. Everywhere else, the file answers and nothing is asked outside.
- A request that the file does not have fails the test, also if the code hides it. So does an answer that nobody needs.
- Keys are not saved: those in `secrets`, those in the headers of a request, and fields such as `access_token`. Of the
  headers of an answer only a few are kept. If something still looks like a key, nothing is written. Names and addresses
  of people stay, so record with an account that is made for tests, and read the file before you commit it.
- Record again every month, because services change. The file has the day in `on`.

## Time

Do not wait for real in a test. Move the clock:

- Code on Effect: `yield* TestClock.adjust("1 hour")`, with `TestClock.layer()` from `effect/testing`. Start the work with
  `Effect.forkChild` first, because nothing goes on until the clock moves.
- Other code: `t.mock.timers.enable({ apis: ["Date", "setTimeout"] })` in Node, and `vi.useFakeTimers()` in Vitest.
- **With a real database keep the real clock.** Its answers come from outside, and under a test clock a time limit never
  ends, so the test hangs. Make the limit short with a setting, and wait with `until` or `jobsDone`.
- If a test needs only another date, give the code the date.

## All of it

| From | What | For |
| --- | --- | --- |
| `.` | `guard`, `attempted`, `cleanEnvironment` | no internet, no settings |
| | `listening`, `misbehaving`, `FAULTS` | a server of the test, and one that does everything wrong |
| | `pretendStorage` | S3 |
| | `recorded` | answers of a real service, without its keys |
| | `pooled` | a pooler in transaction mode in front of Postgres |
| | `freePort`, `until`, `atEnd` | ports, waiting for something, cleaning up in the right order |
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
