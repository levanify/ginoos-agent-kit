/** `agent-brain serve`: the server, the dashboard and the work in the background. Loaded only for this command, because all others need no database. */
import { fileURLToPath } from "node:url";
import { layer as peopleLayer, People } from "@agent-access/client/effect";
import { DocParser } from "@agent-doc-parser/client/effect";
import { isOnThisComputer } from "@miso-agent-stack/product/effect";
import { runProduct, secretIn, serve } from "@miso-agent-stack/product/effect/node";
import { ConfigProvider, Console, type Duration, Effect, Layer, Redacted } from "effect";
import { Site } from "../actions/entering.js";
import type { Settings } from "../config.js";
import type { Models } from "../core/brain.js";
import { filesFrom } from "../core/files.js";
import { embedderFrom, organiserFrom } from "../core/models.js";
import { localOcr } from "../core/ocr.js";
import { upkeep } from "../core/upkeep.js";
import { databaseAt } from "../promises.js";
import { appAt, projectOf } from "../server/http.js";
import { linesTo } from "../server/log.js";
import { pageIn } from "../server/web.js";
import { failed, hostOf, originOf, ownerKeyIn, why } from "./remote.js";
import type { Typed } from "./words.js";

/** Alone on this computer it starts without any setting. The key is beside the brains. */
const ownerKey = (set: Settings, host: string) =>
  Object.keys(set.people).length || !isOnThisComputer(host)
    ? Effect.succeed(null)
    : Effect.try({
        try: () => secretIn(ownerKeyIn(set.home)),
        catch: (error) => failed(why(error)),
      });
const parserOf = ({ localOcr: language, parser }: Settings) =>
  language
    ? Effect.fromResult(localOcr(language))
    : parser
      ? DocParser.make({
          ...parser,
          key: parser.key === undefined ? undefined : Redacted.make(parser.key),
        })
      : Effect.succeed(null);
const modelsOf = Effect.fnUntraced(function* (set: Settings) {
  return {
    organiser: yield* Effect.fromResult(organiserFrom(set.organiser)),
    labeller: yield* Effect.fromResult(organiserFrom(set.labeller)),
    embedder: yield* Effect.fromResult(embedderFrom(set.embedder)),
    files: yield* filesFrom(set.files, set.s3),
    parser: yield* parserOf(set),
    monthlyTokenLimit: set.monthlyTokenLimit,
    callsAtOnce: set.callsAtOnce,
  } satisfies Models;
});

/** What a program knows that starts this server itself, as the failure tests do. */
export interface Given {
  /** Who people are. Left out: the settings say it. */
  readonly people?: Layer.Layer<People>;
  /** How often upkeep looks for brains with something new. */
  readonly every?: Duration.Input;
  /** Called once it answers. */
  readonly up?: () => void;
}
export function start(set: Settings, words: Typed, given: Given = {}): void {
  const host = hostOf(set, words),
    origin = originOf(set, words);
  const around = Effect.gen(function* () {
    const key = given.people ? null : yield* ownerKey(set, host);
    const models = yield* modelsOf(set);
    const people =
      given.people ??
      peopleLayer(projectOf(origin)).pipe(
        Layer.provide(
          ConfigProvider.layer(
            ConfigProvider.fromUnknown({ ...set.people, ...(key && { OWNER_KEY: key }) }),
          ),
        ),
      );
    const site = Layer.effect(
      Site,
      Effect.map(People, (who) => ({
        origin: projectOf(origin).origin,
        people: who,
        models,
        creditsPerMillionTokens: set.creditsPerMillionTokens,
      })),
    );
    const app = appAt({
      origin,
      page: pageIn(fileURLToPath(new URL("../../web", import.meta.url))),
      maxFileBytes: set.maxFileBytes,
    });
    return {
      key,
      models,
      app,
      services: Layer.provideMerge(
        site,
        Layer.mergeAll(people, databaseAt(set.db, { pool: set.dbPool }, 3)),
      ),
    };
  });
  const main = Effect.gen(function* () {
    const { key, models, app, services } = yield* around;
    // Docker kills it after ten seconds. What is open gets three to answer, and what it writes gets five more to be saved, two of them from the database itself. What agents did takes five at most to report.
    return yield* Effect.gen(function* () {
      yield* serve(app, { port: set.port, host, lastAnswers: "3 seconds" });
      yield* Console.log(
        `Brain server on ${origin}${key ? `\n  owner key  ${key}   (to sign in, kept in ${ownerKeyIn(set.home)})` : ""}\n  agents     ${origin}/mcp\n  model      ${models.organiser?.name ?? models.labeller?.name ?? "none: everything can be searched. For labels or facts, set AGENT_BRAIN_LLM."}${models.labeller && models.organiser ? `\n  labels     ${models.labeller.name}` : ""}\n  originals  ${models.files.name}\n  parser     ${set.localOcr ? `local OCR ${set.localOcr}` : (set.parser?.url ?? "none: scans and pictures are kept, without their text. Set AGENT_DOC_PARSER_URL.")}`,
      );
      yield* Effect.forkScoped(upkeep(models, undefined, given.every));
      given.up?.();
      return yield* Effect.never;
    }).pipe(Effect.scoped, Effect.provide(services));
  });
  // On standard error, with the time. Standard output is for what a person started it for.
  const lines = linesTo((message, at) => {
    process.stderr.write(`${at.toISOString()} ${message}\n`);
  });
  runProduct(main, lines, { longestStop: "9 seconds", logs: "whole" });
}
