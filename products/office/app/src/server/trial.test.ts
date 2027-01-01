import { once } from 'node:events'
import { createServer } from 'node:http'
import { Effect } from 'effect'
import { expect, it } from 'vitest'
import { trialIn } from './trial.ts'

it.each([
  [400, false],
  [429, false],
  [503, false],
  [408, true],
  [500, true],
  [502, true],
  [504, true],
])(
  'V07 says whether a letter may have been taken when the service answers with %i [cap:WORK-H4]',
  async (status, maybeTaken) => {
    const service = createServer((_, answer) => answer.writeHead(status).end('{}'))
    service.listen(0, '127.0.0.1')
    await once(service, 'listening')
    const at = service.address(),
      address = `http://127.0.0.1:${typeof at === 'object' && at !== null ? at.port : 0}/emails`,
      limits = { days: 14, files: 100, agentWork: 200, requests: null, agentWorkOfAllTrials: 500 },
      letters = { address, from: 'office@example.com', secret: 'key-1' },
      plans = await Effect.runPromise(trialIn(JSON.stringify({ ...limits, letters }), () => undefined)),
      sent = plans.letters?.({
        which: 'last',
        organisation: 'org_1',
        to: ['ana@acme.test'],
        subject: 'Hello',
        text: '',
      })
    await expect(sent).rejects.toMatchObject({ status, maybeTaken })
    service.closeAllConnections()
    service.close()
  },
)
