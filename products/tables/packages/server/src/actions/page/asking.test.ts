/** The compiler looks at these: the arguments of `run` have their types, whatever else a definition has. */
import { Effect, Schema } from "effect";
import { expect, expectTypeOf, test } from "vitest";
import type { Actor } from "../../rules/people.ts";
import { forPerson, forVisitor } from "./asking.ts";

const body = Schema.Struct({ title: Schema.String }),
  query = Schema.Struct({ after: Schema.String });
const done = Effect.succeed({});

test("a handler knows who asks, and the parts of the address", () => {
  const asks = [
    forPerson({
      ...{ method: "GET", path: "/api/bases/:id" },
      run: Effect.fnUntraced(function* (asked, actor) {
        expectTypeOf(actor).toEqualTypeOf<Actor>();
        expectTypeOf(asked.params).toEqualTypeOf<Readonly<Record<"id", string>>>();
        expectTypeOf(asked.body).toEqualTypeOf<undefined>();
        return yield* done;
      }),
    }),
    forPerson({
      ...{ method: "POST", path: "/api/bases/:id/:table", body },
      run: Effect.fnUntraced(function* (asked, actor) {
        expectTypeOf(actor).toEqualTypeOf<Actor>();
        expectTypeOf(asked.params).toEqualTypeOf<Readonly<Record<"id" | "table", string>>>();
        expectTypeOf(asked.body).toEqualTypeOf<typeof body.Type>();
        return yield* done;
      }),
    }),
    forPerson({
      ...{ method: "GET", path: "/api/bases", query },
      run: Effect.fnUntraced(function* (asked, actor) {
        expectTypeOf(actor).toEqualTypeOf<Actor>();
        expectTypeOf(asked.query).toEqualTypeOf<typeof query.Type>();
        return yield* done;
      }),
    }),
    forPerson({
      ...{ method: "POST", path: "/api/bases", body, query, first: () => done },
      run: Effect.fnUntraced(function* (asked, actor) {
        expectTypeOf(actor).toEqualTypeOf<Actor>();
        expectTypeOf(asked.body).toEqualTypeOf<typeof body.Type>();
        expectTypeOf(asked.query).toEqualTypeOf<typeof query.Type>();
        return yield* done;
      }),
    }),
    forVisitor({
      ...{ method: "GET", path: "/api/forms/:id" },
      run: Effect.fnUntraced(function* (asked, visitor) {
        expectTypeOf(visitor).toEqualTypeOf<string>();
        expectTypeOf(asked.params.id).toEqualTypeOf<string>();
        return yield* done;
      }),
    }),
  ];
  expect(asks.map(({ path }) => path)).toHaveLength(5);
});
