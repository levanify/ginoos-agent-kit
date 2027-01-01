import type { Letter, Office } from '@office/server'
import { scheduler } from 'node:timers/promises'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { company, makePlace, openOffice, saying, toldOf, type Company, type Place } from './test-office.ts'

const day = 86_400_000,
  limits = { files: null, agentWork: null, requests: null }
describe('a letter about the end of a trial', () => {
  const clock = { now: new Date('2027-01-01T12:00:00Z') },
    asked: Letter[] = [],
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
        payment: { planOf: () => Promise.resolve(undefined), close: () => Promise.resolve() },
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
    await place.database.ask('update job set taken_until = null where done_at is null')
    await office.plans.run()
  }
  const sent = (its: Company): number => asked.filter((letter) => letter.organisation === its.id).length
  const open = async (its: Company): Promise<number> =>
    (
      await place.database.ask(
        "select 1 from job where organisation_id = $1 and what = 'look at the organisation' and done_at is null and due_at <= now()",
        [its.id],
      )
    ).length

  it('V07 is not sent again when the service may have taken it and only its answer was lost [cap:WORK-H4]', async () => {
    const its = await isDue('lost')
    answers = () => Promise.reject(Object.assign(new Error('The line was cut'), { maybeTaken: true }))
    await looks(its)
    for (let i = 0; i < 5; i++) await triesAgain()
    expect(sent(its)).toBe(1)
    expect(await open(its)).toBe(0)
    expect(reported).toContainEqual(saying('Nobody knows whether'))
  })
  it('V07 is sent again when the service did not take it, and then no more [cap:WORK-H4]', async () => {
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
  it.each([1, 2])(
    'V07 is taken once when statement %i about it fails in the database, also after a refusal [cap:WORK-H4]',
    async (which) => {
      const its = await isDue(`broken-${which}`),
        name = `letter_${which}`
      await place.database.ask(`create sequence ${name}`)
      await place.database.ask(
        `create function ${name}() returns trigger language plpgsql security definer as $$ begin
         if nextval('public.${name}') = ${which} then raise exception 'broken' using errcode = '57P01'; end if; return new; end $$`,
      )
      await place.database.ask(
        `create trigger ${name} before update of first_letter_at on plan for each row when (old.organisation_id = '${its.id}') execute function ${name}()`,
      )
      const taken: Letter[] = []
      let refuses = which === 2
      answers = (letter) => {
        if (refuses) {
          refuses = false
          return Promise.reject(new Error('Not now'))
        }
        taken.push(letter)
        return Promise.resolve()
      }
      await looks(its)
      for (let i = 0; i < 4; i++) await triesAgain()
      await place.database.ask(`drop trigger ${name} on plan`)
      expect(taken.length).toBe(1)
    },
  )
  it('V07 is not sent again when the service never answers, and the work of others goes on [cap:WORK-H4]', async () => {
    const its = await isDue('silent'),
      other = await company(office, 'other')
    answers = () => new Promise(() => undefined)
    const both = Promise.all([looks(its), looks(other)]).then(() => 'done')
    expect(await Promise.race([both, scheduler.wait(10_000).then(() => 'nothing came')])).toBe('done')
    for (let i = 0; i < 5; i++) await triesAgain()
    expect(sent(its)).toBe(1)
    expect([await open(its), await open(other)]).toEqual([0, 0])
  }, 30_000)
})
