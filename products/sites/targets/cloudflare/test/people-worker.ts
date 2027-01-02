/** Asks who somebody is and tells what agents did, in workerd, for `people.test.ts`. */

import { People } from "@agent-access/client/effect";
import { type Env, peopleLayer, providerOf } from "@agent-sites/core";
import { env, waitUntil } from "cloudflare:workers";
import { ConfigProvider, Effect, Layer, Scope } from "effect";

const layer = peopleLayer({ appOrigin: "http://localhost" }, { waitUntil }).pipe(
  Layer.provide(ConfigProvider.layer(providerOf(env as unknown as Env))),
);
const people = Effect.runSync(
  Effect.provide(People, Effect.runSync(Layer.buildWithScope(layer, Scope.makeUnsafe()))),
);

/** Who was asked about, once for each request that began. */
const begun: string[] = [];

export default {
  async fetch(request: Request): Promise<Response> {
    const { pathname, searchParams } = new URL(request.url);
    const person = searchParams.get("person") ?? "";
    if (pathname === "/begun") return Response.json(begun.filter((each) => each === person).length);
    if (pathname === "/did") {
      const agent = {
        person: { id: person, name: person, email: `${person}@example.com`, confirmed: true },
        ...{ organizations: [], principals: [], signedOutAt: null, scopes: [] },
        ...{ agent: { id: "claude", name: "Claude" }, organization: "studio" },
      };
      await Effect.runPromise(people.record(agent, { action: "create_site", outcome: "ok" }));
      return new Response();
    }
    begun.push(person);
    const asking = Effect.runPromise(people.identity(person));
    // As when somebody closes the page while it loads.
    if (pathname === "/gone") return new Response();
    return Response.json(await asking);
  },
};
