import { Effect } from 'effect'
import { onDisk } from './trouble.ts'

export const isMissing = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT'
export const ifThere = <T>(ask: () => Promise<T>): Effect.Effect<T | undefined> =>
  // oxlint-disable-next-line kit/no-or-die -- a file that is there and cannot be read is a broken disk, and nobody here can go on
  Effect.catchTag(onDisk(ask), 'DiskRefused', ({ cause }) => (isMissing(cause) ? Effect.undefined : Effect.die(cause)))
