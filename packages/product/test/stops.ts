/** Whole programs with work under way, for the tests that stop them. */
import { Console, Context, Effect, Layer, Schema, Stream } from "effect";
import {
  action,
  bridge,
  closing,
  httpApp,
  product,
  route,
  streamed,
  webHandler,
} from "../src/effect/index.ts";
import { runProduct, serve, serveStdio } from "../src/effect/node.ts";

const kinds = {
  server() {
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
        route("POST", "/far", () => Effect.andThen(arrives, Effect.never)),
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
    void close();
  },
  /** It never closes. Its loop goes on for ever, its layer and its work only sleep. */
  open() {
    const loop = Effect.forkScoped(Effect.forever(Effect.sleep("10 seconds")));
    const layer = Layer.effectDiscard(Effect.andThen(loop, Effect.sleep("200 millis")));
    const { run } = bridge(layer);
    void run(Effect.sleep("200 millis")).then(() => console.log("done"));
  },
  /** Nobody reads its answer, which has no end. */
  unread() {
    const parts = Stream.map(Stream.forever(Stream.make(1)), () => new Uint8Array(9));
    const app = httpApp({ routes: [route("GET", "/", () => streamed(parts))] });
    const { run } = bridge(Layer.empty);
    void run(webHandler(app))
      .then((handle) => handle(new Request("http://a.test/")))
      .then(() => console.log("answered"));
  },
  /** Its server and a part of its layer never close, and one part has no name. */
  stuck() {
    const hang = Effect.sync(() => console.log("asked")).pipe(
      Effect.andThen(Effect.never),
      Effect.uninterruptible,
    );
    const app = httpApp({ routes: [route("GET", "/", () => hang)] });
    const never = (name: string) =>
      Layer.effectDiscard(Effect.addFinalizer(() => closing(name, Effect.never)));
    const main = Effect.flatMap(serve(app, { port: 0 }), ({ port }) =>
      Console.log(`http://127.0.0.1:${port}/`),
    );
    const isNamed = process.env.NAMED === "yes";
    const nameless = Layer.effectDiscard(Effect.addFinalizer(() => Effect.never));
    const layer = isNamed ? Layer.merge(never("the browser"), never("the encoder")) : nameless;
    runProduct(main, layer, { longestStop: "500 millis" });
  },
  /** What the layer closes only sleeps, and it closes to its end. */
  closing() {
    const last = Effect.andThen(
      Effect.sleep("200 millis"),
      Effect.sync(() => console.log("closed")),
    );
    const { run, close } = bridge(Layer.effectDiscard(Effect.addFinalizer(() => last)));
    void run(Effect.void).then(close);
  },
};
kinds[process.argv[2] as keyof typeof kinds]();
