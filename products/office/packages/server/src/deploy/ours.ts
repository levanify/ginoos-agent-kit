import { Effect, type Schema } from 'effect'

export const ours = <T>(read: Effect.Effect<T, Schema.SchemaError>): Effect.Effect<T> =>
  // oxlint-disable-next-line kit/no-or-die -- only this program wrote what is read here, so another form is a bug of ours
  Effect.catchTag(read, 'SchemaError', (error) => Effect.die(error))
