# Doc Parser

Extracts clean, structured text from PDFs (preserving layout and tables), scanned pages, photos of documents, and Office files—ready for models and search indexes. Powered by [Docling](https://docling.ai) running locally on your own hardware.

[Source](https://github.com/levanify/ginoos-agent-kit/tree/main/products/doc-parser) · [v%doc-parser%](%doc-parser-release%) · Docker (~8 GB RAM) · port 5001 · [Full reference](/reference/sdks/doc-parser)

**Use Doc Parser when** you need reliable text extraction from uploaded files. It is completely stateless and stores nothing.

[Get started](https://github.com/levanify/ginoos-agent-kit/tree/main/products/doc-parser#start-it) · [Call from code](https://github.com/levanify/ginoos-agent-kit/tree/main/products/doc-parser#use-it) · [Sizing, workers, and error handling](https://github.com/levanify/ginoos-agent-kit/blob/main/products/doc-parser/docs/self-hosting.md)

The client for your code needs `effect` beside it, in exactly the version 4.2.3.

The first startup downloads several gigabytes of models. Poll `http://localhost:5001/ready` to see when it's ready to accept requests.

## Pairing with Brain

[Brain](./brain) parses most text documents on its own. To handle photos, scans, and complex PDF layouts, set `AGENT_DOC_PARSER_URL` and `AGENT_DOC_PARSER_KEY` on your Brain server.

## Limitations

- Uses a single shared API key—never expose it directly to the public internet.
- Backend service only: no web UI and no MCP tools.
- Doesn't manage users, so it doesn't require Access.
