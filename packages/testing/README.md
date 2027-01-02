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

## What goes wrong with every server one day

`failureTests` runs ten tests on the real server of a product, as a process of its own, on a real Postgres:

| Test | What has to be so |
| --- | --- |
| Cold read | An action that reads writes nothing and starts nothing on a fresh server. With more data it needs as many statements |
| Interrupt | Who goes away at any statement leaves nothing half done, and the same call then works |
| Crash | Killed after each save, every change and its jobs are done exactly once |
| Stop | It answers what was asked, takes nothing new, and ends in time without leaving a program behind |
| Refuse | Every action is refused to whoever is not signed in, lacks one right, or is of another organization, and to whoever loses the right while the action waits |
| Secrets | No key, no address with one and nothing that people wrote is in the log |
| Many servers | Eight start at once, on an empty database and on that of the last release |
| Bad neighbour | In a queue, what cannot be read and what never answers holds up nothing else |
| Not saved | The database fails at each write, before and after it: nothing happens twice, and no answer says "failed" when it was saved |
| Two at once | The same change happens once, and of two others none is lost without a word |

A product brings two files. The first is a **test program**: its own server, with pretend people in place of Agent
Access. It gets `PORT`, `HOST` and `DATABASE_URL`, and ends with `ready({ origin, callers })`. The second says how each
action is tried:

```ts
const tests = failureTests({
  program: new URL("program.ts", import.meta.url),
  database: testDatabase,
  actions: {
    list_notes: { input: () => ({}) },
    add_to_note: {
      on: newNote, // makes what it is about
      input: ({ note }, text) => ({ note, text, changeId: text }),
      happened: async ({ call }, { note }, text) =>
        (await call("read_note", { note })).body.split(text).length - 1, // how often
    },
    send_letter: "The post office has no test account.",
  },
  losing: { take: ({ tell }) => tell("leave") },
  programs: "Notes starts no other programs.",
  queue: "Notes does everything while somebody waits for it.",
  released: "Notes was never released.",
});
describe("what goes wrong one day", { concurrent: true }, () => {
  for (const { name, options, run } of tests) test(name, options, run);
});
```

- It works with Vitest and with `node:test` (there it is `{ concurrency: 4 }`). Put it into `tests/failures/`, and run it
  in the script `test:failures`, which is a job with a Postgres in CI. If ten minutes are not enough, write
  `"ci": { "test:failures": { "shards": 2 } }` into `package.json`. See `products/template/tests/failures` and
  `products/crm/tests/failures`. If a single test takes that long, make several lists and number them, as Tables does:
  `failureTests(tried, 1)`.
- The list asks the server for its tools. One that `actions` does not know fails.
- **Nothing is left out without a reason.** In place of an example stands a sentence that says why, and `leaveOut` does
  the same for a whole test. All reasons are in the name of the first test, so everybody sees them in the log. Write
  down only what is so for good. A test that fails is no reason.
- `text` is another one each time. Make the ID of the change from it, so that the same text is the same change.
- `again` has the codes with which the same change is refused the second time, and `behind` those for a change that came
  after another one. Without them, both have to work.
- `comesRound` says how many milliseconds a server is watched that nobody asks anything, such as 3000 for one that looks
  for work every two seconds. What it does by itself is no part of an action.
- `remembers` says why a fresh server asks the database for more the first time, and `starts` why reading starts a program,
  such as one that draws for everybody and then stays. `saves` says why reading writes something down, such as what an
  agent was shown.
- `asSeenBy` is for a product that gives each caller a token of their own, such as for what they were shown. It gives the
  thing as this caller sends it, so that who lacks a right is refused for that and not for the token of somebody else.
- `apart` says why somebody of another organization is not refused when they send our IDs, such as `markRead` of messages,
  which finds only their own. That nothing of ours changed is tried all the same.
- `losing.underWay` is for a product where another service decides who may do what, and is asked once per request. Once it
  has asked, the request is answered although the right ends meanwhile, and the next one is refused. If the product itself
  keeps who may do what, leave it out: then also the request that is under way has to be refused.
- An action without MCP has `at: "POST /api/notes/:note"`. A product without MCP says why in `mcp`.
- `programs` makes the server start `STUBBORN`, a program that ignores the request to end and has a child of its own.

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
| | `freePort`, `until`, `atEnd`, `must` | ports, waiting for something, cleaning up in the right order, a value that has to be there |
| `./failures` | `failureTests`, `STUBBORN` | the ten tests of above |
| `./program` | `ready` | the last line of a test program |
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
