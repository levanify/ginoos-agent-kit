import { actionClient, type OfficeActionClient } from '@office/core'
import type { Caller } from './test-office.ts'

type Connect = (who: Caller) => OfficeActionClient
const connect: Connect = (who) => actionClient((name, input) => who.send(name, input))
export const withClient = async <T>(check: (connect: Connect) => Promise<T>): Promise<T> => check(connect)
