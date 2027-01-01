import { once } from 'node:events'
import { createServer } from 'node:net'
import { expect, it } from 'vitest'
import { mayHaveBeenTaken } from './letters.ts'

const failed = async (port: number, signal?: AbortSignal): Promise<unknown> => {
  const init = { method: 'POST', body: 'a letter', ...(signal === undefined ? {} : { signal }) },
    [end] = await Promise.allSettled([fetch(`http://127.0.0.1:${port}`, init)])
  return end.status === 'rejected' ? end.reason : undefined
}
it('V07 knows that a letter may have been taken when the line is cut or nothing comes, and was not when nobody listens [cap:WORK-H4]', async () => {
  const service = createServer((socket) => {
    socket.on('error', () => undefined)
    socket.resume()
    if (state.cuts) socket.once('data', () => socket.destroy())
  })
  const state = { cuts: true }
  service.listen(0, '127.0.0.1')
  await once(service, 'listening')
  const at = service.address(),
    port = typeof at === 'object' && at !== null ? at.port : 0
  expect(mayHaveBeenTaken(await failed(port))).toBe(true)
  state.cuts = false
  expect(mayHaveBeenTaken(await failed(port, AbortSignal.timeout(300)))).toBe(true)
  const closed = once(service, 'close')
  service.close()
  await closed
  expect(mayHaveBeenTaken(await failed(port))).toBe(false)
})
it('V07 takes the word of the program that sends, and else any other error as a refusal [cap:WORK-H4]', () => {
  expect(mayHaveBeenTaken(Object.assign(new Error('Who knows'), { maybeTaken: true }))).toBe(true)
  expect(mayHaveBeenTaken(new Error('The address is wrong'))).toBe(false)
  expect(mayHaveBeenTaken(Object.assign(new Error('No sign-in'), { code: 'EAUTH' }))).toBe(false)
})
