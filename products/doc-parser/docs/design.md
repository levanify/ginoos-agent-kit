# Design

## What it is for

Several products need text out of files. Reading simple formats takes a few lines of code and belongs in the product. Reading a scan or a table in a PDF takes models, gigabytes of memory and seconds of CPU for each page. That part is here, once.

## What was decided

**Docling as it is.** It reads layout, tables, scans and pictures, runs offline, is MIT licensed and has its own server, `docling-serve`. We run the official image with settings. There is no server of ours in front: it would add a hop, and code to keep in step, for nothing a product needs.

**A client in between.** Products use `@agent-doc-parser/client` and see `parse(name, bytes)`. Retries, polling, options and the meaning of errors are in one place. If Docling is replaced, products do not notice.

**One client in two forms.** The work is written once, with Effect, in `service.ts`. `@agent-doc-parser/client` gives it out as promises with a `DocParserError`, and `@agent-doc-parser/client/effect` as a service with typed failures. `index.ts` only translates: it runs the effect, turns a failure into the error, and hands an `AbortSignal` on as an interruption.

**The queue engine, not the simple one.** `docling-serve` has three engines:

| Engine | How it works | Why, or why not |
|---|---|---|
| `local` | API and models in one process | Tasks live in that process, so a second copy does not know them. It cannot scale out. |
| `rq` | API, a Redis queue, any number of workers | **Used here.** Workers share nothing, so more of them means more files at a time. Any API copy can answer for any task. |
| `ray` | A Ray cluster | Can split one large PDF over several workers and share fairly between tenants. A cluster to run, so only when one of those is what you lack. |

The client speaks to all three the same way. Changing the engine is a change of settings.

**The queue keeps nothing.** Redis runs in memory with no disk. If it restarts, tasks are gone, the client finds its task missing and sends the file again. The product holds the original, so nothing is lost and there is no second place with copies of documents.

**The client sends a file again, three times at most.** When a worker is killed, Docling marks its file as failed and does not retry it. So the client does. It stops after three attempts, because a file that kills workers would otherwise kill them for ever.

**Whose fault it is, is part of the answer.** Docling reports a broken file inside a task that succeeded, and a broken service as a failed task. The client keeps that difference as `unreadable` and `unavailable`.

## What it does not do

- Keep files or results. Results stay for minutes, until they are fetched.
- Know who asks. There is one key for all products that use it. Who may see a document is up to the product.
- Read what plain code reads well, like mail, CSV or text. `reads(name)` says which files are worth sending.
