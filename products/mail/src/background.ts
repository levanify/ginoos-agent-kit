import type { People } from '@agent-access/client'
import type { Service } from './service.ts'
import type { Local } from './store.ts'
/** Syncs that no request asked for. Each asks first whether the owner of the account still exists. */
export function backgroundSync(mail: Service, people: People) {
  const { db } = mail,
    scheduled = new Set<string>()
  async function sync(a: Local) {
    try {
      if (await people.identity(a.owner)) await mail.run(a.owner, a.id, 'sync', {})
    } catch {
      /* A directory outage must not authorize a sync. The next poll repairs what was missed. */
    }
  }
  return {
    /** After a notification of the provider. Several within a second are one sync. */
    wake(a: Local, renew = false) {
      if (renew && a.watch) {
        a.watch.renew = 0
        db.save(a)
      }
      if (scheduled.has(a.id)) return
      scheduled.add(a.id)
      setTimeout(() => {
        scheduled.delete(a.id)
        void sync(a)
      }, 1000).unref()
    },
    async poll() {
      const due = (a: Local) =>
        !mail.locks.has(a.id) && Date.now() - a.synced >= 55000 && !(a.backoff && a.backoff > Date.now())
      await Promise.all(db.accounts().filter(due).map(sync))
    },
  }
}
