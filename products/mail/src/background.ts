import type { People } from '@agent-access/client'
import { isDue, whoIs, type Service } from './service.ts'
import type { Local, Who } from './store.ts'
/** Syncs that no request asked for. Each asks first whether the owner of the account may still use it. */
export function backgroundSync(mail: Service, people: People) {
  const { db } = mail,
    scheduled = new Set<string>()
  async function sync(a: Local, work: (who: Who) => Promise<unknown>) {
    try {
      const identity = await people.identity(a.owner)
      if (identity) await work(whoIs(identity))
    } catch {
      /* A directory outage must not authorize a sync. The next poll repairs what was missed. */
    }
  }
  return {
    /** After a notification of the provider. Several within a second are one sync. */
    async wake(a: Local, renew = false) {
      if (renew)
        await db.change(a, ({ watch }) =>
          watch?.id === a.watch?.id && watch ? { watch: { ...watch, renew: 0 } } : {},
        )
      if (scheduled.has(a.id)) return
      scheduled.add(a.id)
      setTimeout(() => {
        scheduled.delete(a.id)
        void sync(a, (who) => mail.run(who, a.id, 'sync', {}))
      }, 1000).unref()
    },
    async poll() {
      const due = (await db.accounts()).filter((a) => !mail.locks.has(a.id) && isDue(a))
      await Promise.all(due.map((a) => sync(a, (who) => mail.poll(who, a.id))))
    },
  }
}
