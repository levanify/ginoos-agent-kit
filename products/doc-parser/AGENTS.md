# Working in this repository

Read `docs/design.md` first. Before changing how the service is run, read `docs/self-hosting.md`.

- We do not change Docling and do not wrap its server. This repository holds a client, and the settings to run it.
- Nothing of Docling shows in what the client exports. Its names may change, ours may not.
- `packages/client` has no dependencies and uses web APIs only: no `node:` imports, `Buffer` or `process`.
- An error says whose fault it is: `unreadable` the file's, `unavailable` the service's, `refused` the settings'.
  A caller throws a file away on the first and keeps it on the others, so a wrong code loses documents.
- Files are untrusted. Workers have no way out to the internet. Do not open one.
- Images are pinned to a version. When you raise it, read its release notes and let CI run the real service.
- A number in the docs was measured, and the docs say on what.
- Comments say why, not what. No dead code, no speculative options.

Commands: `pnpm check` runs lint, types and tests. `pnpm format` fixes the format. With `DOC_PARSER_URL` and
`DOC_PARSER_KEY` set, `pnpm test` also asks a real service.
