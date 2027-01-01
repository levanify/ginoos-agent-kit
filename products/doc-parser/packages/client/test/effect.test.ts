import { describe, expect, it } from "@effect/vitest";
import { Cause, Effect, Exit, Fiber, Redacted, Schema } from "effect";
import { TestClock } from "effect/testing";
import {
  DocParser,
  docParserLayer,
  type DocParserSettings,
  FileUnreadable,
  ParserRefused,
  ParserUnavailable,
} from "../src/effect.ts";
import { done, file, SUBMIT, task } from "./stand-in.ts";

/** The entry for products on Effect. What a file becomes is tested through the promises, which stand on this. */
const never = () => new Promise<Response>(() => {});
const answers = (url: string) =>
  Response.json(
    url.endsWith(SUBMIT)
      ? task("pending").body
      : url.includes("/status/")
        ? task("success").body
        : done("Read").body,
  );
const using = (send: (url: string, init: RequestInit) => Response | Promise<Response>, more = {}) =>
  docParserLayer({
    url: "http://service",
    ...more,
    fetch: async (input, init = {}) => send(String(input), init),
  });
const parse = Effect.flatMap(DocParser, (parser) => parser.parse("a.pdf", file));

it.effect("reads a file as a service", () =>
  Effect.gen(function* () {
    const parser = yield* DocParser;
    expect([parser.reads("a.pdf"), parser.reads("a.doc")]).toEqual([true, false]);
    expect(yield* parser.ready).toBe(true);
    expect(yield* parser.parse("a.pdf", file)).toEqual({
      text: "Read",
      pages: ["Read"],
      missing: null,
    });
  }).pipe(Effect.provide(using(answers))),
);

it.effect("has the languages of the moment when a file is sent", () => {
  const sent: unknown[] = [];
  let language = "en";
  const settings: DocParserSettings = {
    url: "http://service",
    get languages() {
      return [language];
    },
    fetch: async (input, init) => {
      if (init?.body instanceof FormData) sent.push(init.body.getAll("ocr_lang"));
      return answers(String(input));
    },
  };
  return Effect.gen(function* () {
    yield* parse;
    language = "de";
    yield* parse;
    expect(sent).toEqual([["en"], ["de"]]);
  }).pipe(Effect.provide(docParserLayer(settings)));
});

describe("a failure has a kind of its own, a status, and says what to do next", () => {
  it.effect("the file", () =>
    Effect.gen(function* () {
      const failure = yield* Effect.flip(parse);
      expect(failure).toBeInstanceOf(FileUnreadable);
      expect(failure).toMatchObject({
        _tag: "FileUnreadable",
        status: 422,
        code: "unreadable",
        message: "The file is too large.",
        next: "Keep the file and note why. The same file fails again.",
      });
    }).pipe(Effect.provide(using(() => new Response(null, { status: 413 })))),
  );

  it.effect("the settings, already when the layer is made", () =>
    Effect.gen(function* () {
      const settings: DocParserSettings = { url: "http://host", key: Redacted.make("se\ncret") };
      const failure = yield* DocParser.make(settings).pipe(Effect.flip);
      expect(failure).toBeInstanceOf(ParserRefused);
      expect(failure).toMatchObject({ status: 500, code: "refused" });
      expect(failure.next).toContain("A person has to fix");
      expect(JSON.stringify([failure, settings])).not.toContain("cret");
    }),
  );

  it.effect("the service, after the time that one file has", () =>
    Effect.gen(function* () {
      const reading = yield* Effect.forkChild(Effect.flip(parse));
      yield* TestClock.adjust("59 minutes");
      expect(reading.pollUnsafe()).toBeUndefined();
      yield* TestClock.adjust("1 minute");
      const failure = yield* Fiber.join(reading);
      expect(failure).toBeInstanceOf(ParserUnavailable);
      expect(failure).toMatchObject({ status: 503, code: "unavailable" });
      expect(failure.message).toContain("did not finish in time: it said 503: busy");
    }).pipe(Effect.provide(using(() => new Response("busy", { status: 503 })))),
  );

  it.effect("and can be sent on as data", () =>
    Effect.gen(function* () {
      const Failure = Schema.Union([FileUnreadable, ParserUnavailable, ParserRefused]);
      const failure = new ParserUnavailable({ message: "Later." });
      const sent = yield* Schema.encodeEffect(Failure)(failure);
      expect(sent).toEqual({
        _tag: "ParserUnavailable",
        message: "Later.",
        next: "Keep the file and try later.",
      });
      expect(yield* Schema.decodeEffect(Failure)(sent)).toBeInstanceOf(ParserUnavailable);
      expect(
        [FileUnreadable, ParserUnavailable, ParserRefused].map(
          (kind) => kind.ast.annotations?.httpApiStatus,
        ),
      ).toEqual([422, 503, 500]);
    }),
  );
});

it.effect("whoever is interrupted stops the request and gives the place back", () => {
  let stopped = 0;
  let hangs = true;
  const layer = using(
    (url, { signal }) => {
      if (!hangs) return answers(url);
      signal?.addEventListener("abort", () => stopped++);
      return never();
    },
    { atOnce: 1, maxWaiting: 1 },
  );
  return Effect.gen(function* () {
    const atService = yield* Effect.forkChild(parse, { startImmediately: true });
    const waiting = yield* Effect.forkChild(parse, { startImmediately: true });
    expect((yield* Effect.flip(parse)).message).toContain("queue is full");
    hangs = false;
    yield* Fiber.interrupt(waiting);
    yield* Fiber.interrupt(atService);
    expect(stopped).toBe(1);
    const end = yield* Fiber.await(atService);
    expect(Exit.isFailure(end) && Cause.hasInterruptsOnly(end.cause)).toBe(true);
    expect((yield* Effect.all([parse, parse], { concurrency: 2 })).length).toBe(2);
  }).pipe(Effect.provide(layer));
});

it.effect("does not wait for a connection that will not close", () =>
  Effect.gen(function* () {
    const reading = yield* Effect.forkChild(parse, { startImmediately: true });
    yield* Effect.promise(() => new Promise((next) => setImmediate(next)));
    const stopping = yield* Effect.forkChild(Fiber.interrupt(reading), { startImmediately: true });
    yield* TestClock.adjust("1 second");
    yield* Fiber.join(stopping);
  }).pipe(
    Effect.provide(using(() => new Response(new ReadableStream({ cancel: () => never().then() })))),
  ),
);
