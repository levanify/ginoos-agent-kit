import { Schema } from 'effect'

export interface Letter {
  readonly which: 'first' | 'last'
  readonly organisation: string
  readonly to: readonly string[]
  readonly subject: string
  readonly text: string
}
export type SendLetter = (letter: Letter) => Promise<void>

const beforeSending =
  /^(E(CONNREFUSED|NOTFOUND|AI_AGAIN|HOSTUNREACH|NETUNREACH|DNS|TLS|AUTH|NOAUTH|ENVELOPE|MESSAGE)|(CONNECTION|GREETING|DNS)_TIMEOUT|UND_ERR_CONNECT_TIMEOUT)$/
const isCoded = Schema.is(Schema.Struct({ code: Schema.String })),
  hasCause = Schema.is(Schema.Struct({ cause: Schema.Unknown })),
  saysSo = Schema.is(Schema.Struct({ maybeTaken: Schema.Literal(true) })),
  isBrokenOff = Schema.is(Schema.Struct({ name: Schema.Literals(['AbortError', 'TimeoutError']) }))
export const mayHaveBeenTaken = (error: unknown): boolean => {
  if (saysSo(error) || isBrokenOff(error)) return true
  const coded = [error, hasCause(error) ? error.cause : undefined].filter(isCoded)
  return coded.length > 0 && !coded.some(({ code }) => beforeSending.test(code))
}

const inWords = (at: Date): string =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' }).format(at)
export function letterFor(
  which: 'first' | 'last',
  {
    organisation,
    name,
    to,
    origin,
    locks,
    goes,
  }: {
    readonly organisation: string
    readonly name: string
    readonly to: readonly string[]
    readonly origin: string
    readonly locks: Date
    readonly goes: Date
  },
): Letter {
  return {
    which,
    organisation,
    to,
    subject: `${name} will be closed on ${inWords(locks)}`,
    text: `The plan of ${name} has ended. Until ${inWords(locks)} everybody can still open and download the files: ${origin}/\n\nAfter that day nobody can open them, and on ${inWords(goes)} everything is deleted for good. If you take a plan before then, everything comes back as it was.${which === 'last' ? '\n\nThis is the last letter before that.' : ''}`,
  }
}
