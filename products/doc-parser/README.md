# Agent Doc Parser

Turns files into text that a search or a model can use: PDFs with their layout, tables, scans, photos of documents, and files of Office, LibreOffice and iWork. The reading is done by [Docling](https://docling.ai), which is open source and runs on your own machines. Nothing is sent to anyone.

It is a service of its own because reading a document takes far more CPU and memory than anything around it. Products send it a file and get text back. When there are many files, you add workers. The products stay as they are.

```
your product ──► @agent-doc-parser/client ──► API ──► queue ──► worker, worker, worker ...
```

## Start it

You need Docker, and about 8 GB of free memory.

```bash
git clone https://github.com/levanify/ginoos-agent-kit.git
cd ginoos-agent-kit/products/doc-parser
echo "DOC_PARSER_KEY=$(openssl rand -hex 24)" > .env
docker compose up -d
docker compose up -d --scale worker=4     # reads four files at a time
```

On Kubernetes:

```bash
kubectl create namespace doc-parser
kubectl -n doc-parser create secret generic doc-parser --from-literal=key="$(openssl rand -hex 24)"
kubectl apply -k deploy/kubernetes
```

Sizes, scaling and what happens when something fails: [docs/self-hosting.md](docs/self-hosting.md).

## Use it

```ts
import { docParser, DocParserError } from '@agent-doc-parser/client';

const parser = docParser({ url: 'http://localhost:5001', key: process.env.DOC_PARSER_KEY });

if (parser.reads('quote.pdf')) {
  const { text, pages, missing } = await parser.parse('quote.pdf', bytes);
}
```

- `text` is markdown, with tables as tables. `pages` is the same by page for PDF and TIFF, and null for the rest. `missing` says why a part could not be read.
- It waits its turn, tries again when the service is busy or a worker died, and gives up after an hour unless you say otherwise (`timeoutMs`).
- It throws a `DocParserError` with a `code` that says what to do:

| `code` | Whose fault | What to do |
|---|---|---|
| `unreadable` | the file | Keep the file, note why. The same file fails again. |
| `unavailable` | the service | Keep the file and try later. |
| `refused` | the settings | A person has to fix the key or the address. |

Products on [Effect](https://effect.website) take the same client as a service. Its failures are typed, and an interruption stops the request:

```ts
import { DocParser } from '@agent-doc-parser/client/effect';

const program = Effect.gen(function* () {
  const parser = yield* DocParser;
  return yield* parser.parse('quote.pdf', bytes);
}).pipe(
  Effect.catchTag('FileUnreadable', ({ message, next }) => noteWhy(message, next)),
  Effect.provide(DocParser.layer({ url: 'http://localhost:5001', key: Redacted.make(key) })),
);
```

| Failure | `code` | Status |
|---|---|---|
| `FileUnreadable` | `unreadable` | 422 |
| `ParserUnavailable` | `unavailable` | 503 |
| `ParserRefused` | `refused` | 500 |

Each has a `message` and a `next` that says what to do. Make the layer once, because the limits count for each.

The client needs `effect` 4.2.3 beside it, uses web APIs only and has no other dependency. It is not on npm yet: `pnpm --filter @agent-doc-parser/client pack` makes a file you can install.

It does not read the old Office formats `.doc`, `.xls`, `.ppt` and `.rtf`: Docling needs LibreOffice for them, which its image does not have. `reads` says no to them.

For scans in other languages, pass `languages: ['en', 'zh-Hans']`. The names are those of the OCR engine the service uses.

## Develop

With Node 26 and pnpm (`npm install --global pnpm@10.34.11`), in this folder:

```bash
pnpm install
pnpm check                                                                 # standard, lint, types, tests
pnpm test:service                                                          # starts the real service in Docker and asks it
DOC_PARSER_URL=http://localhost:5001 DOC_PARSER_KEY=... pnpm test:service  # asks the one that runs there
```

[docs/design.md](docs/design.md) says what was decided and why.

## Limits and secrets

Keep one client for each tenant or quota group that you trust, use it for all of its files, and check who may read a file before you send it.

- 4 files are at the service at a time (`atOnce`) and 32 more wait in the client (`maxWaiting`). The next one is `unavailable` at once: keep it and try later.
- A file has at most 200 MB (`maxBytes`), and so has the text that comes out of it. Anything larger is `unreadable`.
- After an hour (`timeoutMs`), with waiting and all attempts, a file is `unavailable`.
- The third argument of `parse` is an `AbortSignal`. It stops the waiting, and `parse` throws its reason. A worker that has the file already may still finish it.
- Settings that can never work are `refused` when you call `docParser`.

In logs, keep an id of your own, the outcome, how long it took and how often it was tried. Never the name, the bytes, the text or the key.
