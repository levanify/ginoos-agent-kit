/** The number of a call in Kit leads to the render that it asked for, also in the log of the worker. */
import assert from "node:assert/strict";
import { pretendPeople } from "@agent-access/client/effect/testing";
import { webHandler } from "@miso-agent-stack/product/effect";
import { atEnd, until } from "@miso-agent-stack/testing";
import { Exit, Effect, Layer, Logger, References, Scope } from "effect";
import { test } from "vitest";
import { videoApp } from "../src/app.ts";
import { createClient } from "../src/client.ts";
import { Renderer } from "../src/film.ts";
import { live } from "../src/live.ts";
import { bearer, database, options, origin } from "./support.ts";

test("the log of a render has the number of the call that asked for it", async (t) => {
  const lines: Readonly<Record<string, unknown>>[] = [];
  const logger = Logger.make(({ message, fiber }) => {
    lines.push({ says: [message].flat()[0], ...fiber.getRef(References.CurrentLogAnnotations) });
  });
  const people = pretendPeople(options);
  const key = people.allow(people.person("Alice").id);
  const film = Renderer.of({ render: () => Effect.succeed(Uint8Array.of(1)) });
  const server = live({ origin, database: await database(t) }, Layer.succeed(Renderer, film)).pipe(
    Layer.provideMerge(people.layer),
    Layer.provideMerge(Logger.layer([logger])),
  );
  const scope = Effect.runSync(Scope.make());
  atEnd(t, () => Effect.runPromise(Scope.close(scope, Exit.void)));
  const services = await Effect.runPromise(Layer.buildWithScope(server, scope));
  const handle = await Effect.runPromise(
    Effect.provideContext(webHandler(videoApp(origin)), services),
  );

  const trace = crypto.randomUUID();
  const sdk = createClient({
    ...{ origin, token: key },
    fetch: (url, init) => handle(new Request(url, init)),
  });
  const { id } = await sdk.create({ title: "What somebody wrote" });
  const asked = await handle(
    new Request(`${origin}/v1/videos/${id}/jobs`, {
      ...{ method: "POST", body: JSON.stringify({ revision: 1 }) },
      headers: { ...bearer(key), "x-kit-trace": trace },
    }),
  );
  assert.equal(asked.status, 200);
  await until(() => lines.some(({ job }) => job === "render"), {
    what: "the log has the render",
    within: 20_000,
  });
  assert.deepEqual(
    lines.filter(({ job }) => job === "render").map(({ says, id, call }) => [says, id, call]),
    [["A job did its work", `${id}:1`, trace]],
  );
  assert.equal((await sdk.status(id)).status, "ready");
  assert.ok(!JSON.stringify(lines).includes("What somebody wrote"));
});
