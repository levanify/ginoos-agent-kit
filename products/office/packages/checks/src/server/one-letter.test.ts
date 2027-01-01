import type { Letter, Office } from '@office/server'
import { scheduler } from 'node:timers/promises'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { company, makePlace, openOffice, saying, toldOf, type Company, type Place } from './test-office.ts'

const day = 86_400_000,
  limits = { files: null, agentWork: null, requests: null }
describe('a letter about the end of a trial', () => {
  const clock = { now: new Date('2027-01-01T12:00:00Z') },
    asked: Letter[] = [],
    paid = new Set<string>(),
    reported: string[] = []
  let place: Place, office: Office
  let answers: (letter: Letter) => Promise<void> = () => Promise.resolve()
  beforeAll(async () => {
    place = await makePlace()
    office = openOffice(place, {
      now: () => clock.now,
      report: (error) => {
        reported.push(toldOf(error))
      },
      plans: {
        trial: { name: 'trial', ...limits, days: 14 },
        payment: {
          planOf: (id) => Promise.resolve(paid.has(id) ? { name: 'paid', ...limits } : undefined),
          close: () => Promise.resolve(),
        },
        secondsForAnAnswer: 1,
        letters: (letter) => {
          asked.push(letter)
          return answers(letter)
        },
      },
    })
  }, 60_000)
  afterAll(async () => {
    await office.close()
    await place.drop()
  })
  const isDue = async (name: string): Promise<Company> => {
    answers = () => Promise.resolve()
    const its = await company(office, name)
    clock.now = new Date(clock.now.getTime() + 75 * day)
    return its
  }
  const looks = async (its: Company): Promise<void> => {
    await office.plans.look(its.id)
    await office.plans.run()
  }
  const triesAgain = async (): Promise<void> => {
    await place.database.ask(
      "update job set taken_until = now() - interval '1 second' where taken_until is not null and done_at is null",
    )
    await office.plans.run()
  }
  const sent = (its: Company): number => asked.filter((letter) => letter.organisation === its.id).length
  const nextDay = (days = 1): void => {
    clock.now = new Date(clock.now.getTime() + days * day)
  }
  const unclear = (): Promise<void> =>
    Promise.reject(Object.assign(new Error('The service answered with 500'), { maybeTaken: true }))
  const planOf = async (
    its: Company,
  ): Promise<{ readonly first: unknown; readonly last: unknown; readonly closed: unknown } | undefined> =>
    (
      await place.database.ask(
        'select l.first_letter_at as first, l.last_letter_at as last, o.closed_for as closed from plan l join organisation o on o.id = l.organisation_id where o.id = $1',
        [its.id],
      )
    )[0]

  it('V07 is sent again a day later, and not at once, when its answer was lost [cap:WORK-H4]', async () => {
    const its = await isDue('lost')
    answers = unclear
    await looks(its)
    for (let i = 0; i < 5; i++) await triesAgain()
    await looks(its)
    expect(sent(its)).toBe(1)
    expect(await planOf(its)).toMatchObject({ first: null })
    expect(reported).toContainEqual(saying('It is sent again in about a day'))
    nextDay()
    answers = () => Promise.resolve()
    await looks(its)
    nextDay()
    await looks(its)
    expect(sent(its)).toBe(2)
    expect(await planOf(its)).toMatchObject({ first: new Date(clock.now.getTime() - day) })
  })
  it('V07 comes, and no file is locked before, when the service answers with 500 for two days [cap:WORK-H4]', async () => {
    const its = await company(office, 'two-days'),
      id = await its.boss.note('Plan', ['one'], its.shared),
      taken: Letter[] = []
    const comesOnTheThirdDay = async (): Promise<void> => {
      for (const answer of [unclear, unclear, (letter: Letter) => Promise.resolve(void taken.push(letter))]) {
        nextDay()
        answers = answer
        await looks(its)
        await triesAgain()
      }
    }
    nextDay(75)
    await comesOnTheThirdDay()
    expect(taken.map(({ which }) => which)).toEqual(['first'])
    nextDay(26)
    await comesOnTheThirdDay()
    expect(taken.map(({ which }) => which)).toEqual(['first', 'last'])
    nextDay(6)
    await looks(its)
    expect(await planOf(its)).toMatchObject({ closed: null })
    expect(await its.boss.lines(id)).toEqual(['one'])
    nextDay()
    await looks(its)
    expect(await planOf(its)).toMatchObject({ closed: 'ended' })
  })
  it('V07 counts as sent after three days on which nobody knows, and the operator reads whose it was [cap:WORK-H4]', async () => {
    const its = await isDue('three-days')
    answers = unclear
    for (const _ of [1, 2, 3]) {
      expect(await planOf(its)).toMatchObject({ first: null })
      nextDay()
      await looks(its)
      await triesAgain()
    }
    const counts = clock.now
    nextDay()
    await looks(its)
    expect(sent(its)).toBe(3)
    expect(await planOf(its)).toMatchObject({ first: counts, last: null, closed: null })
    expect(reported).toContainEqual(saying(`"three-days" (${its.id}), 3 times in a row. It counts as sent now`))
  })
  it('V07 begins to count again after the service refused it, and after a plan that was paid [cap:WORK-H4]', async () => {
    const its = await isDue('in-a-row')
    const on = async (answer: () => Promise<void>): Promise<void> => {
      nextDay()
      answers = answer
      await looks(its)
    }
    await on(unclear)
    await on(unclear)
    await on(() => Promise.reject(new Error('Too many letters at once')))
    await on(unclear)
    await on(unclear)
    expect(await planOf(its)).toMatchObject({ first: null })
    paid.add(its.id)
    await looks(its)
    paid.delete(its.id)
    await looks(its)
    nextDay(75)
    await on(unclear)
    expect(await planOf(its)).toMatchObject({ first: null })
  })
  it('V07 is sent again at once when the service did not take it, and then no more [cap:WORK-H4]', async () => {
    const its = await isDue('refused')
    answers = () => Promise.reject(new Error('Too many letters at once'))
    await looks(its)
    await triesAgain()
    expect(sent(its)).toBe(2)
    answers = () => Promise.resolve()
    for (let i = 0; i < 3; i++) await triesAgain()
    await looks(its)
    expect(sent(its)).toBe(3)
  })
  it('V07 is sent again after an error that nobody thought of [cap:WORK-H4]', async () => {
    const its = await isDue('unexpected')
    answers = () => {
      throw new TypeError('This is a mistake in the program that sends')
    }
    await looks(its)
    answers = () => Promise.resolve()
    for (let i = 0; i < 3; i++) await triesAgain()
    expect(sent(its)).toBe(2)
  })
  it.each(['taken', 'unclear'])(
    'V07 is sent once more, and no five times, when the database fails once as it notes a letter that was %s [cap:WORK-H4]',
    async (how) => {
      const its = await isDue(`broken-${how}`),
        name = `notes_${how}`
      await place.database.ask(`create sequence ${name}`)
      await place.database.ask(
        `create function ${name}() returns trigger language plpgsql security definer as $$ begin
         if nextval('public.${name}') = 1 then raise exception 'broken' using errcode = '57P01'; end if; return new; end $$`,
      )
      await place.database.ask(
        `create trigger ${name} before update on plan for each row when (old.organisation_id = '${its.id}') execute function ${name}()`,
      )
      answers = how === 'taken' ? () => Promise.resolve() : unclear
      await looks(its)
      for (let i = 0; i < 4; i++) await triesAgain()
      await place.database.ask(`drop trigger ${name} on plan`)
      expect(sent(its)).toBe(2)
    },
  )
  it('V07 goes to two organisations a day later when the service never answered, and holds up nobody [cap:WORK-H4]', async () => {
    const its = await isDue('silent'),
      other = await company(office, 'also-silent')
    nextDay(75)
    answers = () => new Promise(() => undefined)
    const both = Promise.all([looks(its), looks(other)]).then(() => 'done')
    expect(await Promise.race([both, scheduler.wait(10_000).then(() => 'nothing came')])).toBe('done')
    for (let i = 0; i < 5; i++) await triesAgain()
    expect([sent(its), sent(other)]).toEqual([1, 1])
    answers = () => Promise.resolve()
    nextDay()
    await looks(its)
    await looks(other)
    expect([sent(its), sent(other)]).toEqual([2, 2])
    expect([await planOf(its), await planOf(other)]).toMatchObject([{ first: clock.now }, { first: clock.now }])
  }, 30_000)
})
