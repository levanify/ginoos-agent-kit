import * as oauth from 'oauth4webapi'
import { z } from 'zod'
import { MailError, type Message, type Provider } from './sdk.ts'
import { AUTH, type Grant, type Local, type Store } from './store.ts'
export type Config = {
  origin: string
  push?: import('./notifications.ts').PushConfig
  clients: Partial<Record<Provider, { id: string; secret: string }>>
  fetch?: typeof fetch
}
const tokens = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().optional(),
  expires_in: z.coerce.number().optional(),
  scope: z.string().optional(),
})
const identity = z.object({
  id: z.string().min(1),
  email: z.string().nullish(),
  mail: z.string().nullish(),
  userPrincipalName: z.string().nullish(),
})
const gmail = 'https://www.googleapis.com/auth/gmail.modify'
const ms = 'https://login.microsoftonline.com/common/oauth2/v2.0'
const services = {
  gmail: {
    issuer: 'https://accounts.google.com',
    authorization_endpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
    token_endpoint: 'https://oauth2.googleapis.com/token',
    scope: gmail + ' https://www.googleapis.com/auth/userinfo.email',
    identity: 'https://www.googleapis.com/oauth2/v2/userinfo',
  },
  outlook: {
    issuer: 'https://login.microsoftonline.com/common/v2.0',
    authorization_endpoint: ms + '/authorize',
    token_endpoint: ms + '/token',
    scope: 'offline_access User.Read Mail.ReadWrite Mail.Send',
    identity: 'https://graph.microsoft.com/v1.0/me?$select=id,mail,userPrincipalName',
  },
}
export class Authorization {
  config: Config
  private db: Store
  private renewals = new Map<string, Promise<Grant>>()
  constructor(db: Store, config: Config) {
    this.db = db
    this.config = config
  }
  /** Every request that leaves this server starts here, so none follows a redirect or waits forever. */
  fetch(url: string | URL, init: RequestInit = {}, timeout = 15000) {
    return (this.config.fetch ?? fetch)(url, {
      ...init,
      redirect: 'error',
      signal: AbortSignal.timeout(timeout),
    })
  }
  async begin(
    owner: string,
    provider: Provider,
    browser: string,
    organization: string | null = null,
    accountId?: string,
  ) {
    const client = this.config.clients[provider]
    if (!client) throw new MailError('setup', 'Configure this provider on the mail server first.')
    const state = oauth.generateRandomState(),
      verifier = oauth.generateRandomCodeVerifier(),
      svc = services[provider]
    const expires = Date.now() + 600000
    await this.db.begin(state, { owner, provider, verifier, browser, organization, accountId, expires })
    const url = new URL(svc.authorization_endpoint)
    url.search = new URLSearchParams({
      client_id: client.id,
      redirect_uri: this.config.origin + '/oauth/' + provider,
      response_type: 'code',
      scope: svc.scope,
      state,
      code_challenge_method: 'S256',
      code_challenge: await oauth.calculatePKCECodeChallenge(verifier),
      ...(provider === 'gmail'
        ? { access_type: 'offline', prompt: 'consent select_account' }
        : { prompt: 'select_account' }),
    }).toString()
    return { url: url.href }
  }
  async finish(owner: string, provider: Provider, browser: string, url: URL) {
    const state = url.searchParams.get('state') ?? '',
      p = await this.db.finish(state)
    if (
      !p ||
      p.provider !== provider ||
      p.owner !== owner ||
      !browser ||
      browser !== p.browser ||
      p.expires < Date.now()
    )
      throw AUTH()
    const client = this.config.clients[provider],
      svc = services[provider]
    if (!client) throw AUTH()
    const params = oauth.validateAuthResponse(svc, { client_id: client.id }, url, state)
    const code = params.get('code')
    if (!code) throw AUTH()
    const grant = await this.exchange(provider, {
      grant_type: 'authorization_code',
      code,
      redirect_uri: this.config.origin + '/oauth/' + provider,
      code_verifier: p.verifier,
    })
    const info = await this.fetch(svc.identity, { headers: { Authorization: 'Bearer ' + grant.access } })
    if (!info.ok) throw AUTH()
    const { data } = identity.safeParse(await info.json()),
      email = data?.email || data?.mail || data?.userPrincipalName
    if (!data || !email) throw AUTH()
    const { accountId, organization } = p
    return { email, grant: { ...grant, subject: data.id }, accountId, organization }
  }
  async exchange(provider: Provider, params: Record<string, string>): Promise<Grant> {
    const client = this.config.clients[provider],
      svc = services[provider]
    if (!client) throw AUTH()
    const res = await this.fetch(svc.token_endpoint, {
      method: 'POST',
      body: new URLSearchParams({ ...params, client_id: client.id, client_secret: client.secret }),
    })
    if (res.status >= 500 || res.status === 429)
      throw new MailError('provider', 'Authorization service temporarily unavailable.', 503)
    if (!res.ok) throw AUTH()
    const { data } = tokens.safeParse(await res.json())
    const scopes = (data?.scope ?? svc.scope)
      .toLowerCase()
      .split(' ')
      .map((s) => s.replace('https://graph.microsoft.com/', ''))
    const refresh = data?.refresh_token || params.refresh_token
    if (
      !data ||
      !refresh ||
      !(provider === 'gmail' ? [gmail] : ['mail.readwrite', 'mail.send']).every((s) => scopes.includes(s))
    )
      throw AUTH()
    return {
      access: data.access_token,
      refresh,
      expires: Date.now() + (data.expires_in || 3600) * 1000,
      subject: '',
    }
  }
  /**
   * A provider may end the access when the same refresh token comes twice, so requests that need a new token at the
   * same moment share one renewal. Other servers cannot ask meanwhile, because `Service.alone` keeps them away.
   */
  async token(a: Local) {
    if (!a.grant) throw AUTH()
    if (a.grant.expires < Date.now() + 60000) {
      let renewal = this.renewals.get(a.id)
      if (!renewal) {
        renewal = this.renew(a, a.grant).finally(() => this.renewals.delete(a.id))
        this.renewals.set(a.id, renewal)
      }
      a.grant = await renewal
    }
    return a.grant.access
  }
  private async renew(a: Local, old: Grant): Promise<Grant> {
    const { refresh, subject } = old
    const fresh = await this.exchange(a.provider, { grant_type: 'refresh_token', refresh_token: refresh })
    let grant = { ...fresh, subject }
    await this.db.change(a, (now) => {
      // Somebody connected the mailbox again meanwhile, and that access is the one to keep.
      if (now.grant && now.grant.refresh !== refresh) grant = now.grant
      return { grant }
    })
    return grant
  }
}
export const bases = {
  gmail: 'https://gmail.googleapis.com/gmail/v1/users/me',
  outlook: 'https://graph.microsoft.com/v1.0/me',
}
type Call = {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  body?: unknown
  headers?: Record<string, string>
}
/** Whether `fetch` failed before there was a connection, so that nothing can have arrived. */
function neverConnected(error: unknown) {
  const cause = error instanceof Error ? error.cause : undefined
  const reasons: unknown[] = cause instanceof AggregateError ? cause.errors : [cause]
  const known = z.union([
    z.object({ code: z.enum(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT']) }),
    z.object({ syscall: z.enum(['connect', 'getaddrinfo']) }),
  ])
  return reasons.length > 0 && reasons.every((reason) => known.safeParse(reason).success)
}
/** What Gmail and Graph share: a signed request that stays inside one account of the provider. */
export abstract class Remote {
  a: Local
  db: Store
  auth: Authorization
  /**
   * True once a write may have changed something at the provider. One that it refused, or that never
   * reached it, does not count. An unclear answer does.
   */
  touched = false
  constructor(a: Local, db: Store, auth: Authorization) {
    this.a = a
    this.db = db
    this.auth = auth
  }
  /** One message as the provider has it now. */
  abstract metadata(id: string): Promise<Message>
  /** Brings one message up to date in the list. */
  async load(id: string) {
    try {
      await this.db.put(this.a, await this.metadata(id))
    } catch (e) {
      if (!(e instanceof MailError && e.status === 404)) throw e
      await this.db.drop(this.a, id)
    }
  }
  /**
   * Brings these messages up to date, four at a time. One that the provider cannot give is noted, so that
   * it holds up no other. Four at once are an outage: then the rest waits for the next sync, which begins
   * with those that were not tried yet.
   */
  async take(ids: Iterable<string>) {
    const missed = new Set(this.a.missed)
    const fresh = new Set(ids),
      again = [...missed].filter((id) => fresh.has(id))
    const rows = [...[...fresh].filter((id) => !missed.has(id)), ...again]
    for (let i = 0; i < rows.length; i += 4) {
      const group = rows.slice(i, i + 4)
      const results = await Promise.allSettled(group.map((id) => this.load(id)))
      const reasons = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []))
      const refused = reasons.find((e) => e instanceof MailError && [401, 429].includes(e.status))
      if (refused) throw refused
      const known = group.every((id) => missed.has(id))
      for (const [n, id] of group.entries()) {
        missed.delete(id)
        if (results[n]?.status !== 'rejected') continue
        missed.add(id)
        await this.db.keep(this.a, id)
      }
      this.a.missed = [...missed]
      if (reasons.length < 4) continue
      if (known) return
      throw reasons[0]
    }
  }
  /** Sends a request and gives the answer in the shape of `schema`. */
  async read<T>(schema: z.ZodType<T>, path: string, call: Call = {}): Promise<T> {
    const text = await this.request(path, call)
    try {
      return schema.parse(text ? JSON.parse(text) : {})
    } catch {
      // The cause quotes the answer, which holds mail. It must not travel with the error.
      throw new MailError('provider', 'The provider sent an answer that Agent Mail does not know.', 502)
    }
  }
  /** Sends a request whose answer does not matter, as long as the provider accepted it. */
  async request(path: string, call: Call = {}, retry = true): Promise<string> {
    const { a } = this,
      { method = 'GET', body, headers } = call,
      base = bases[a.provider],
      url = new URL(path.startsWith('https://') ? path : base + path)
    const isGraphSubscription =
      a.provider === 'outlook' && /^\/v1\.0\/subscriptions(\/[a-zA-Z0-9._-]+)?$/.test(url.pathname)
    if (
      url.origin !== new URL(base).origin ||
      url.username ||
      url.password ||
      (!isGraphSubscription && !url.pathname.startsWith(new URL(base).pathname + '/'))
    )
      throw new MailError('cursor', 'Invalid provider continuation.')
    const token = await this.auth.token(a)
    const write = method !== 'GET'
    const sent = this.auth.fetch(
      url,
      {
        method,
        headers: {
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json',
          ...(a.provider === 'outlook' ? { Prefer: 'IdType="ImmutableId"' } : {}),
          ...headers,
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      },
      20000,
    )
    const response = await sent.catch((error: unknown) => {
      if (write && !neverConnected(error)) this.touched = true
      throw error
    })
    const refused = response.status >= 400 && response.status < 500 && response.status !== 408
    if (write && !refused) this.touched = true
    if (response.status === 401 && a.grant && retry && !write) {
      // Another request may have had the same answer, and got a new token already.
      if (a.grant.access === token) a.grant.expires = 0
      return this.request(path, call, false)
    }
    if (response.status === 401) throw AUTH()
    if (response.status === 404 || response.status === 410)
      throw new MailError('missing', 'No longer available from this account.', response.status)
    if (response.status === 412)
      throw new MailError('conflict', 'Changed elsewhere. Refresh before editing.', 409)
    if (
      response.status === 429 ||
      (response.status === 403 && /rateLimit|quota/i.test(await response.text()))
    ) {
      const seconds = Number(response.headers.get('Retry-After')) || 60
      await this.db.change(a, { backoff: Date.now() + 1000 * seconds })
      throw new MailError('throttled', 'Provider limit reached. Retry later.', 429)
    }
    if (!response.ok)
      throw new MailError('provider', 'The provider could not complete this action.', response.status)
    return response.text()
  }
}
