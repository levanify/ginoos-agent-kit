# Agent Doc Parser

Turns files into text that a search or a model can use: PDFs with their layout, tables, scans, photos of documents, Office files. The reading is done by [Docling](https://docling.ai), which is open source and runs on your own machines. Nothing is sent to anyone.

It is a service of its own because reading a document takes far more CPU and memory than anything around it. Products send it a file and get text back. When there are many files, you add workers. The products stay as they are.

```
your product ──► @agent-doc-parser/client ──► API ──► queue ──► worker, worker, worker ...
```

## Start it

You need Docker, and about 8 GB of free memory.

```bash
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

- `text` is markdown, with tables as tables. `pages` is the same by page, or null for formats without pages. `missing` says why a part could not be read.
- It waits its turn, tries again when the service is busy or a worker died, and gives up after an hour unless you say otherwise (`timeoutMs`).
- It throws a `DocParserError` with a `code` that says what to do:

| `code` | Whose fault | What to do |
|---|---|---|
| `unreadable` | the file | Keep the file, note why. The same file fails again. |
| `unavailable` | the service | Keep the file and try later. |
| `refused` | the settings | A person has to fix the key or the address. |

The client has no dependencies and uses web APIs only. It is not on npm yet: `pnpm --filter @agent-doc-parser/client pack` makes a file you can install.

For scans in other languages, pass `languages: ['en', 'zh-Hans']`. The names are those of the OCR engine the service uses.

## Develop

```bash
pnpm install
pnpm check                                                         # lint, types, tests
DOC_PARSER_URL=http://localhost:5001 DOC_PARSER_KEY=... pnpm test  # also against a real service
```

[docs/design.md](docs/design.md) says what was decided and why.

### Bounding work in client 0.2

Keep a client per trusted tenant or quota group, reuse it for that group's requests and check file access before submission. The default is four conversions plus 32 waiting files and a maximum of 200 MiB per file. Set atOnce, maxWaiting, maxBytes and timeoutMs for tighter budgets. The timeout covers the local queue and all attempts. Pass an AbortSignal as the third parse argument to stop waiting and abandon polling. A worker that already accepted work may finish it.

A full queue, expired budget or worker outage is unavailable. Retain the original. A size violation is unreadable and invalid settings are refused. Keep only a caller-owned job ID, status, duration and retry count in operational records. Never include the name, bytes, extracted text or service credentials.
