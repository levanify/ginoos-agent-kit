import { createRemoteJWKSet, jwtVerify } from 'jose'
import { z } from 'zod'
import { randomBytes } from 'node:crypto'
import type { Local } from './store.ts'
import type { Remote } from './auth.ts'
import { MailError } from './sdk.ts'
export type PushConfig = {
  google?: { topic: string; subscription: string; serviceAccount: string }
  microsoft?: boolean
}
const graphUrl = 'https://graph.microsoft.com/v1.0/subscriptions'
const googleKeys = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'))
const day = 86400000
const lease = z.object({ id: z.string(), expirationDateTime: z.string() })
export async function renew(remote: Remote) {
  const { a, auth, db } = remote,
    { push, origin } = auth.config
  if (!push || a.demo || (a.watch && a.watch.renew > Date.now())) return
  if (a.provider === 'gmail' && push.google) {
    const { expiration } = await remote.read(z.object({ expiration: z.coerce.number() }), '/watch', {
      method: 'POST',
      body: { topicName: push.google.topic },
    })
    await db.change(a, { watch: { id: a.email, renew: Math.min(expiration - 3600000, Date.now() + day) } })
  }
  if (a.provider === 'outlook' && push.microsoft) {
    const expirationDateTime = new Date(Date.now() + 5 * day).toISOString()
    if (a.watch) {
      try {
        const r = await remote.read(lease, graphUrl + '/' + encodeURIComponent(a.watch.id), {
          method: 'PATCH',
          body: { expirationDateTime },
        })
        await db.change(a, { watch: { ...a.watch, renew: Date.parse(r.expirationDateTime) - day } })
        return
      } catch (e) {
        if (!(e instanceof MailError && [404, 410].includes(e.status))) throw e
      }
    }
    const secret = randomBytes(32).toString('hex')
    const r = await remote.read(lease, graphUrl, {
      method: 'POST',
      body: {
        changeType: 'created,updated,deleted',
        notificationUrl: origin + '/hooks/outlook',
        lifecycleNotificationUrl: origin + '/hooks/outlook',
        resource: '/me/messages',
        expirationDateTime,
        clientState: secret,
      },
    })
    await db.change(a, { watch: { id: r.id, secret, renew: Date.parse(r.expirationDateTime) - day } })
  }
}
export async function unsubscribe(remote: Remote) {
  const { a } = remote
  if (!a.watch) return
  if (a.provider === 'gmail') await remote.request('/stop', { method: 'POST' })
  else await remote.request(graphUrl + '/' + encodeURIComponent(a.watch.id), { method: 'DELETE' })
}
export async function verifyPubSub(header: string, origin: string, serviceAccount: string) {
  const token = header.match(/^Bearer (\S+)$/)?.[1]
  if (!token) return false
  try {
    const { payload } = await jwtVerify(token, googleKeys, {
      algorithms: ['RS256'],
      issuer: ['https://accounts.google.com', 'accounts.google.com'],
      audience: origin + '/hooks/gmail',
      requiredClaims: ['exp', 'iat'],
    })
    return payload.email === serviceAccount && payload.email_verified === true
  } catch {
    return false
  }
}
export function graphWake(accounts: Local[], event: { subscriptionId: string; clientState: string }) {
  return accounts.filter(
    (a) =>
      a.provider === 'outlook' &&
      a.watch?.secret &&
      a.watch.id === event.subscriptionId &&
      a.watch.secret === event.clientState,
  )
}
