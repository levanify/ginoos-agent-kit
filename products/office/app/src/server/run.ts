import { Cause, Effect, Schema } from 'effect'
import { readdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { CannotStart, type Started } from '@office/server/effect'
import { itself, outside } from './outside.ts'

export const tell = (line: string): void => {
  process.stdout.write(`${line}\n`)
}
export const report = (error: unknown): void => {
  process.stderr.write(`${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`)
}
export const isMissing = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT'
export const ifThere = <T>(ask: () => Promise<T>): Effect.Effect<T | undefined> =>
  Effect.catchTag(outside(ask), 'OutsideFailed', ({ cause }) =>
    isMissing(cause) ? Effect.undefined : Effect.die(cause),
  )
export const builtApp = Effect.gen(function* () {
  const folder = fileURLToPath(new URL('../../dist/', import.meta.url)),
    there = yield* ifThere(() => readdir(folder))
  return there?.includes('index.html') === true ? folder : undefined
})

export const command = <E>(work: Effect.Effect<void, E>, report: (error: unknown) => void): void => {
  Effect.runFork(
    Effect.catchCause(work, (cause) =>
      Effect.sync(() => {
        report(itself(Cause.squash(cause)))
        process.exitCode = 1
      }),
    ),
  )
}
export const promised = <T, E>(work: Effect.Effect<T, E>): Promise<T> =>
  Effect.runPromise(Effect.catchCause(work, (cause) => Effect.die(itself(Cause.squash(cause)))))
export const begin = (work: Effect.Effect<void>): void => {
  Effect.runFork(work)
}
export const notStarted = (error: unknown): void => {
  report(Schema.is(CannotStart)(error) ? `The server did not start. ${error.message}` : error)
}
export function untilStopped(close: Effect.Effect<unknown, unknown>): void {
  const stop = (): void => {
    Effect.runFork(
      Effect.matchCause(close, {
        onSuccess: () => process.exit(0),
        onFailure: (cause) => {
          report(itself(Cause.squash(cause)))
          process.exit(1)
        },
      }),
    )
  }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
}
export function run<E>(start: Effect.Effect<Started, E>): void {
  let close: Effect.Effect<unknown, unknown> = Effect.void
  untilStopped(Effect.suspend(() => close))
  command(
    Effect.map(start, ({ office, address }) => {
      close = office.close
      tell('Not every feature has been compared with Microsoft Office. Keep the original of every file that matters')
      tell(`Open ${address}`)
    }),
    notStarted,
  )
}
