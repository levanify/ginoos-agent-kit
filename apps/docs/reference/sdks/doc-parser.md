---
editLink: false
---

<!-- Written by `pnpm reference`. A check fails if it is changed by hand. Seal: 76ae2e067c33427f -->

# Doc Parser: everything it offers

Version 0.4.0: 12 functions. [About Doc Parser](/sdks/doc-parser)

Each entry has a test that uses it. [catalogue.json](https://github.com/levanify/ginoos-agent-kit/blob/main/products/doc-parser/catalogue.json) names them.

## Functions

What the packages export.

### `@agent-doc-parser/client`

- `docParser`
- `docParser().parse`
- `docParser().reads`
- `docParser().ready`
- `DocParserError`

### `@agent-doc-parser/client/effect`

- `DocParser`
- `DocParser.layer`
- `DocParser.make`
- `docParserLayer`
- `FileUnreadable`
- `ParserRefused`
- `ParserUnavailable`
