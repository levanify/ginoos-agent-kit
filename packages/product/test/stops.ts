/** Whole programs with work under way, for the tests that stop them. */
import { Console, Context, Deferred, Effect, Layer, Schema } from "effect";
import { action, bridge, httpApp, product, route } from "../src/effect/index.ts";
import { runProduct, serve, serveStdio } from "../src/effect/node.ts";

const kinds = {
  server() {
    const both = Deferred.makeUnsafe<void>();
    let here = 0;
    const arrives = Effect.sync(() => {
      here += 1;
      if (here === 2) console.log("both");
    });
    const app = httpApp({
      routes: [
        route("POST", "/write", () =>
          Effect.as(Effect.andThen(arrives, Effect.sleep("300 millis")), new Response("saved")),
        ),
        route("POST", "/far", () => Effect.andThen(arrives, Deferred.await(both) as never)),
      ],
    });
    const main = Effect.flatMap(serve(app, { port: 0, lastAnswers: "800 millis" }), ({ port }) =>
      Console.log(`http://127.0.0.1:${port}/`),
    );
    runProduct(main, Layer.empty);
  },
  line() {
    const slow = action({
      ...{ name: "slow", description: "Takes a while.", scope: "read", input: {}, errors: [] },
      answer: Schema.Struct({ is: Schema.String }),
      run: () =>
        Effect.sync(() => console.error("began")).pipe(
          Effect.andThen(Effect.sleep("300 millis")),
          Effect.as({ is: "done" }),
        ),
    });
    const by = Effect.succeed({ scopes: ["read"], services: Context.empty() });
    runProduct(
      serveStdio(product({ name: "p", version: "1", actions: [slow] }), { by }),
      Layer.empty,
      {
        ends: true,
      },
    );
  },
  bridge() {
    const { run, close } = bridge(Layer.empty, { longestClose: "100 millis" });
    run(Effect.sleep("60 seconds")).catch(() => {});
    close();
  },
};
kinds[process.argv[2] as keyof typeof kinds]();
