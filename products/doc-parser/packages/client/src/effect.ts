/** The document parser as an Effect service: `DocParser.layer({ url })`, then `(yield* DocParser).parse(name, bytes)`. */
export type { Parsed } from "./answers.ts";
export {
  type DocParserFailure,
  FileUnreadable,
  ParserRefused,
  ParserUnavailable,
} from "./failures.ts";
export { DocParser } from "./service.ts";
export type { DocParserSettings } from "./settings.ts";
