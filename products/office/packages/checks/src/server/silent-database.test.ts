import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { writeFile } from 'node:fs/promises'
import { connect, createServer, type Socket } from 'node:net'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { scheduler } from 'node:timers/promises'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Office, Plan } from '@office/server'
import { Browser } from './browser.ts'
import { askMcp } from './over-mcp.ts'
import {
  agentOf,
  company,
  headersOf,
  makePlace,
  openOffice,
  originOf,
  toldOf,
  type Company,
  type Place,
} from './test-office.ts'
import { passedSince } from '../speed/since.ts'

const plan: Plan = { name: 'small', files: null, agentWork: null, requests: null }
const late = 'nothing came',
  within = <T>(seconds: number, work: Promise<T>): Promise<T | string> =>
    Promise.race<T | string>([work, scheduler.wait(seconds * 1_000).then(() => late)])
const comesTrue = async (isSo: () => Promise<boolean>): Promise<boolean> => {
  const until = performance.now() + 20_000
  while (performance.now() < until) {
    if (await isSo()) return true
    await scheduler.wait(50)
  }
  return false
}
interface Wire {
  readonly owner: string
  readonly losesTheOpenOnes: () => void
  readonly carriesNothing: () => void
  readonly stop: () => void
}
const wireTo = async (owner: string): Promise<Wire> => {
  const to = new URL(owner),
    open = new Set<Socket>(),
    lost = new Set<Socket>()
  let isSilent = false
  const server = createServer((near) => {
    const far = connect(Number(to.port), to.hostname)
    for (const [one, other] of new Map([
      [near, far],
      [far, near],
    ])) {
      open.add(one)
      one.on('error', () => other.destroy())
      one.on('data', (part) => {
        if (!isSilent && !lost.has(one)) other.write(part)
      })
      one.on('close', () => {
        open.delete(one)
        if (!isSilent && !lost.has(one)) other.destroy()
      })
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const at = server.address(),
    here = new URL(owner)
  here.hostname = '127.0.0.1'
  here.port = typeof at === 'object' && at !== null ? String(at.port) : ''
  return {
    owner: here.toString(),
    losesTheOpenOnes: () => {
      for (const one of open) lost.add(one)
    },
    carriesNothing: () => {
      isSilent = true
    },
    stop: () => {
      for (const one of open) one.destroy()
      server.close()
    },
  }
}

describe('a database that says nothing', () => {
  let place: Place, wire: Wire, office: Office, acme: Company
  const reported: string[] = []
  let planOf: () => Promise<Plan | undefined> = () => Promise.resolve(plan)
  const open = (): Office =>
    openOffice(place, {
      database: { owner: wire.owner, password: place.database.password, secondsForAnAnswer: 1 },
      report: (error) => {
        reported.push(toldOf(error))
      },
      plans: {
        trial: { ...plan, days: 14 },
        payment: { planOf: () => planOf(), close: () => Promise.resolve() },
      },
    })
  const waiting = async (): Promise<number> =>
    (await place.database.ask("select 1 from job where what = 'look at the organisation' and done_at is null")).length
  const allDone = (): Promise<boolean> => comesTrue(async () => (await waiting()) === 0)
  const asksForALook = (): Promise<unknown> =>
    place.database.ask(
      `insert into job (organisation_id, id, what, due_at) values ('${acme.id}', 'j_' || gen_random_uuid(), 'look at the organisation', now()) on conflict do nothing`,
    )
  beforeAll(async () => {
    place = await makePlace()
    wire = await wireTo(place.database.owner)
    office = open()
    acme = await company(office, 'acme')
  }, 120_000)
  afterAll(async () => {
    await office.close()
    wire.stop()
    await place.drop()
  }, 60_000)

  it('E06 tells a reader that the database did not answer, and reads the file again when it does [cap:WORK-H4]', async () => {
    const id = await acme.boss.note('Silent', ['one'], acme.shared)
    wire.losesTheOpenOnes()
    expect(await within(10, Promise.allSettled([acme.boss.lines(id)]))).not.toBe(late)
    await expect.poll(() => acme.boss.lines(id), { timeout: 20_000 }).toEqual(['one'])
  }, 60_000)
  it('E06 goes on with the work behind the scenes after its line to the database fell silent [cap:WORK-H4]', async () => {
    wire.losesTheOpenOnes()
    await scheduler.wait(2_500)
    await asksForALook()
    expect(await allDone()).toBe(true)
  }, 60_000)
  it('E06 goes on with the work behind the scenes after a statement failed once [cap:WORK-H4]', async () => {
    await place.database.ask('create sequence failed_once')
    await place.database.ask(
      `create function fails_once() returns trigger language plpgsql security definer as $$ begin
         if nextval('public.failed_once') = 1 then raise exception 'broken' using errcode = '57P01'; end if; return new; end $$`,
    )
    await place.database.ask(
      'create trigger fails_once before update on job for each row execute function fails_once()',
    )
    await asksForALook()
    expect(await allDone()).toBe(true)
    await place.database.ask('drop trigger fails_once on job')
    expect(reported.some((line) => line.includes('broken'))).toBe(true)
  }, 60_000)
  it('E06 tells a page and an agent that a change may have been saved when the database fails [cap:WORK-H4]', async () => {
    const { key } = await agentOf(acme.boss),
      { port, close } = await office.listen({ port: 0 }),
      at = `http://127.0.0.1:${port}`
    await place.database.ask(
      `create function never_writes() returns trigger language plpgsql as $$ begin raise exception 'no room'; end $$`,
    )
    await place.database.ask(
      'create trigger never_writes before insert on sent for each row execute function never_writes()',
    )
    const asked = { type: 'document', title: 'Plan', changeId: 'g1-unsure' },
      page = await new Browser(at).post('/v1/create', asked, {
        origin: originOf(office),
        ...headersOf(acme.boss.key),
      }),
      agent = await askMcp(at, key, 'tools/call', { name: 'create', arguments: asked })
    await place.database.ask('drop trigger never_writes on sent')
    await close()
    expect(JSON.stringify(page.json)).toContain('may have been saved')
    expect(agent.json).toMatchObject({ result: { isError: true, _meta: { kit: { unconfirmed: true } } } })
  }, 60_000)
  it('E06 goes on with the work behind the scenes after an unexpected error [cap:WORK-H4]', async () => {
    planOf = () =>
      Promise.resolve(
        new Proxy(plan, {
          get: (its, name) => {
            if (name === 'name') throw new Error('nobody thought of this')
            return name === 'files' ? its.files : undefined
          },
        }),
      )
    await asksForALook()
    expect(
      await comesTrue(() => Promise.resolve(reported.some((line) => line.includes('nobody thought of this')))),
    ).toBe(true)
    planOf = () => Promise.resolve(plan)
    await place.database.ask('update job set taken_until = null where done_at is null')
    expect(await allDone()).toBe(true)
  }, 60_000)
  it('V01 stops within ten seconds while the database says nothing and work is under way [cap:WORK-H4]', async () => {
    const silent = await wireTo(place.database.owner),
      stops = openOffice(place, {
        database: { owner: silent.owner, password: place.database.password },
        report: () => undefined,
      }),
      boss = acme.boss.on(stops),
      id = await boss.note('Stops', ['one'], acme.shared)
    silent.carriesNothing()
    const reading = Promise.allSettled([boss.lines(id)])
    await scheduler.wait(2_500)
    const began = performance.now()
    expect(await within(15, stops.close())).toBeUndefined()
    expect(passedSince(began)).toBeLessThan(9_500)
    silent.stop()
    await reading
  }, 60_000)
})

it('V01 ends in order when it is told to stop while it still waits for its database [cap:WORK-H4]', async () => {
  const place = await makePlace(),
    heard = Promise.withResolvers<void>(),
    silent = createServer((socket) => {
      socket.on('error', () => undefined)
      heard.resolve()
    })
  silent.listen(0, '127.0.0.1')
  await once(silent, 'listening')
  const at = silent.address()
  await writeFile(join(place.folder, 'password'), 'nobody-asks')
  const server = spawn(process.execPath, ['app/src/server/serve.ts'], {
      cwd: fileURLToPath(new URL('../../../../', import.meta.url)),
      stdio: 'ignore',
      env: {
        PATH: process.env['PATH'],
        HOME: place.folder,
        OFFICE_ADDRESS: 'http://localhost:4999',
        OFFICE_DATABASE: `postgres://office_owner@127.0.0.1:${typeof at === 'object' ? at?.port : ''}/office`,
        OFFICE_DATABASE_PASSWORD_FILE: join(place.folder, 'password'),
        OFFICE_FILES: join(place.folder, 'files'),
        OFFICE_HOST: '127.0.0.1',
        OFFICE_PORT: '4999',
      },
    }),
    ended = once(server, 'exit')
  try {
    await heard.promise
    server.kill('SIGTERM')
    expect(await ended).toEqual([0, null])
  } finally {
    server.kill('SIGKILL')
    silent.close()
    await place.drop()
  }
}, 60_000)
