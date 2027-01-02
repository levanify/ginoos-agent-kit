import { actionClient, isRefusal, type OfficeActionClient } from '@office/core'
import { Schema } from 'effect'
import type { Caller } from './test-office.ts'

type Connect = (who: Caller) => OfficeActionClient
const Sent = Schema.Record(Schema.String, Schema.Unknown)
const asJson = (value: object): typeof Sent.Type => Schema.decodeUnknownSync(Sent)(JSON.parse(JSON.stringify(value)))
const connect: Connect = (who) =>
  actionClient(async (name, input) => {
    const answer = await who.send(name, asJson(input))
    return isRefusal(answer) ? answer : asJson(answer)
  })
export const withClient = async <T>(check: (connect: Connect) => Promise<T>): Promise<T> => check(connect)
