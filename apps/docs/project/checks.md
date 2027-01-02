# How we test it

Most changes in Miso Agent Stack are written by AI agents, and no human reviews every single line. That means automated checks have to catch regressions reliably. Here's what our checks verify—and what they don't cover yet.

## How a change ships

| Stage | What happens | Typical time |
| --- | --- | --- |
| **Local development** | One command, `pnpm check`, verifies whether a change is ready | A few minutes |
| **Pull request** | GitHub Actions runs the same check, and the tests on Postgres and in the browser, for every product that the change can break | A few minutes |
| **Rule guard** | Checks the PR against the rules on `main`—a PR cannot weaken the checks that judge it | Seconds |
| **Merge** | Blocked until every check passes, including for the owners of the repository | |
| **Nightly suite** | Everything that takes long: packages and containers, servers that are killed at every step, thousands of randomized cases, legacy database upgrades, full browser runs, and cross-product workflows | Minutes (a few hours for Office) |
| **Release** | GitHub checks and builds one product, then publishes its tag, files, and checksums together | Minutes |

## What `pnpm check` verifies

1. **Repository standard.** Every product meets the same [baseline rules](https://github.com/levanify/miso-agent-stack/blob/main/scripts/standard.mjs): an `AGENTS.md` guide, small files, strict TypeScript, no skipped tests, and expiration dates on every exception. In the products written with Effect, each file also has one kind, such as rules or services, and may only import what that kind allows.
2. **Types and linting.** Unhandled errors, floating promises, and circular imports fail the build.
3. **Black-box tests.** Tests exercise the real surfaces users rely on—the web UI, HTTP API, and MCP tools—rather than internal implementation details.

## What the test suite covers

- **Permissions.** Every action is tested as the owner, a teammate, an outsider, and a read-only agent.
- **Idempotency.** Repeating the same request must never apply a change twice.
- **Concurrency.** Simultaneous edits from multiple users are tested in every interleaving so no write is silently lost.
- **Fuzzing.** Randomized strings, formulas, files, and operation sequences; any failure becomes a permanent regression test.
- **Upgrade compatibility.** New versions open real databases produced by earlier releases, also the SQLite files from before the products used Postgres.
- **End-to-end integration.** The demo installs every product from its release artifacts and runs two-user workflows through Miso Agent Stack.

A test suite that never fails proves nothing, so we deliberately injected bugs across every product to see if the tests caught them—and wrote new tests wherever they didn't.

## What isn't proven yet

- **No independent security audit.** Have someone review your deployment before exposing it to external users.
- **Limited production mileage.** Automated tests only catch failure modes someone anticipated.
- **Real storage and poolers.** The tests use a real Postgres, and stand-ins for S3 storage and for PgBouncer.
- **Desktop chat app panels.** Interactive panels have been tested in Chrome, not yet in the Claude, ChatGPT, or Codex desktop apps.
- **Live email accounts in Mail.** Mail has been tested against mocked Gmail and Outlook responses, not live mailboxes.
- **Unfinished Office coverage.** Some Office functions don't have automated test coverage yet—see its [known gaps](https://github.com/levanify/miso-agent-stack/blob/main/products/office/docs/known-gaps.md).

Tests tell you whether a product is correct; [Benchmarks](./benchmarks) measure how *well* it performs.
