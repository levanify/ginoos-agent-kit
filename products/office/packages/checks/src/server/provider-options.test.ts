import { join } from 'node:path'
import { freePort } from '@miso-agent-stack/testing'
import { expect, it } from 'vitest'
import { Schema } from 'effect'
import { makePlace, startAt } from './test-office.ts'

it('V02 rejects a PDF provider switch that is not a boolean before startup [cap:WORK-H4]', async () => {
  const place = await makePlace()
  try {
    const port = await freePort()
    const options = {
      address: 'http://127.0.0.1:' + port,
      port,
      files: join(place.folder, 'files'),
      record: join(place.folder, 'record'),
    }
    for (const value of ['false', 'true', 1, null]) {
      const input = Schema.decodeSync(Schema.Record(Schema.String, Schema.Unknown))({ pdfPages: value })
      const outcome = await startAt(place, { ...options, ...input }).then(
        async (started) => {
          await started.office.close()
          return 'started'
        },
        (error: unknown) => {
          if (error instanceof TypeError) return error.message
          throw error
        },
      )
      expect(outcome).toBe('pdfPages must be a boolean')
    }
  } finally {
    await place.drop()
  }
}, 60000)
