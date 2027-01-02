# Contributing to Agent Office SDK

Start with the [local setup](README.md#run-the-app-locally). For a small fix, include a minimal reproduction in your pull request. For a new API, breaking change, migration or substantial feature, open an issue first.

## Prepare a change

1. Fork this repository, clone your fork and branch from the latest `main`. Use a GitHub no-reply address if you want your email kept private.
2. Read [AGENTS.md](AGENTS.md) for where things go and the rules. What others may use stands in `public.ts` of each package.
3. Reproduce a bug with a test before you fix it, and commit the test first. Use a small made-up file. The name of a test starts with a line of [capabilities.md](docs/capabilities.md).
4. Run `pnpm check`. It takes the tests of the area that you changed. [docs/factory.md](docs/factory.md) says how they are chosen.
5. Open a pull request against `main`. Say how to reproduce the problem, what changes, what you checked and what you could not check. Put what users notice into [the changelog](CHANGELOG.md).

You need Node 26 and pnpm 10.34.11. Tests of the server need Docker. Every command runs in this folder.

| Command | Scope |
| --- | --- |
| `pnpm test packages/core` | The tests of a folder or a file |
| `pnpm typecheck` and `pnpm lint` | Types, and the shared linter in parts. `pnpm lint:own` runs our own rules, and `pnpm lint:files PATH` both on a file or folder |
| `pnpm format` | Writes the format of the files that you changed |
| `pnpm check` | What a pull request has to pass |
| `pnpm check:all` | The same with every test. Run it on a Mac with the public Office files in `reference/` before a release |
| `pnpm --filter @office/app build`, then `node packaging/packages.mjs` | The app and the SDK archives |

## Protect data

Use generated examples or fixtures you have permission to redistribute. Never commit customer documents, licensed models, `.env`, `.local/`, secrets, owner keys, session data or raw logs. Review `git diff --cached` before committing. Use [private reporting](SECURITY.md) for security issues.

Follow the [code of conduct](CODE_OF_CONDUCT.md). By contributing, you agree to license your contribution under the [Apache License 2.0](LICENSE). Identify third-party material and include its original notices.
