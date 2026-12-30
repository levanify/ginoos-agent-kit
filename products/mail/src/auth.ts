import * as oauth from 'oauth4webapi'
import { MailError, type Provider } from './sdk.ts'
import { AUTH, type Grant, type Local, type Store } from './store.ts'
export type Config = {
  origin: string
  push?: import('./notifications.ts').PushConfig
  clients: Partial<Record<Provider, { id: string; secret: string }>>
  fetch?: typeof fetch
}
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
type Pending = {
  owner: string
  verifier: string
  browser: string
  provider: Provider
  expires: number
  accountId?: string
}
export class Authorization {
  config: Config
  pending = new Map<string, Pending>()
  constructor(config: Config) {
    this.config = config
  }
  async begin(owner: string, provider: Provider, browser: string, accountId?: string) {
    const client = this.config.clients[provider]
    if (!client) throw new MailError('setup', 'Configure this provider on the mail server first.')
    const state = oauth.generateRandomState(),
      verifier = oauth.generateRandomCodeVerifier(),
      svc = services[provider]
    for (const [k, v] of this.pending) if (v.expires < Date.now()) this.pending.delete(k)
    this.pending.set(state, { owner, provider, verifier, browser, accountId, expires: Date.now() + 600000 })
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
      p = this.pending.get(state)
    this.pending.delete(state)
    if (
      !p ||
      p.provider !== provider ||
      p.owner !== owner ||
      !browser ||
      browser !== p.browser ||
      p.expires < Date.now()
    )
      throw AUTH()
    const client = this.config.clients[provider]!,
      svc = services[provider]
    const params = oauth.validateAuthResponse(svc, { client_id: client.id }, url, state)
    const grant = await this.exchange(provider, {
      grant_type: 'authorization_code',
      code: params.get('code')!,
      redirect_uri: this.config.origin + '/oauth/' + provider,
      code_verifier: p.verifier,
    })
    const info = await (this.config.fetch ?? fetch)(svc.identity, {
      headers: { Authorization: 'Bearer ' + grant.access },
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    })
    if (!info.ok) throw AUTH()
    const data = (await info.json()) as any,
      email = data.email || data.mail || data.userPrincipalName
    if (!data.id || !email || !grant.refresh) throw AUTH()
    grant.subject = data.id
    return { email: String(email), grant, accountId: p.accountId }
  }
  async exchange(provider: Provider, params: Record<string, string>): Promise<Grant> {
    const client = this.config.clients[provider],
      svc = services[provider]
    if (!client) throw AUTH()
    const res = await (this.config.fetch ?? fetch)(svc.token_endpoint, {
      method: 'POST',
      body: new URLSearchParams({ ...params, client_id: client.id, client_secret: client.secret }),
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    })
    if (res.status >= 500 || res.status === 429)
      throw new MailError('provider', 'Authorization service temporarily unavailable.', 503)
    if (!res.ok) throw AUTH()
    const data = (await res.json()) as any
    const scopes = String(data.scope ?? svc.scope)
      .toLowerCase()
      .split(' ')
      .map((s) => s.replace('https://graph.microsoft.com/', ''))
    if (
      !data.access_token ||
      !(provider === 'gmail' ? [gmail] : ['mail.readwrite', 'mail.send']).every((s) => scopes.includes(s))
    )
      throw AUTH()
    return {
      access: data.access_token,
      refresh: data.refresh_token || params.refresh_token,
      expires: Date.now() + Number(data.expires_in || 3600) * 1000,
      subject: '',
    }
  }
  async token(db: Store, a: Local) {
    if (!a.grant) throw AUTH()
    if (a.grant.expires < Date.now() + 60000) {
      const { refresh, subject } = a.grant
      a.grant = {
        ...(await this.exchange(a.provider, { grant_type: 'refresh_token', refresh_token: refresh })),
        subject,
      }
      db.save(a)
    }
    return a.grant.access
  }
}
export const bases = {
  gmail: 'https://gmail.googleapis.com/gmail/v1/users/me',
  outlook: 'https://graph.microsoft.com/v1.0/me',
}
export class Remote {
  a: Local
  db: Store
  auth: Authorization
  constructor(a: Local, db: Store, auth: Authorization) {
    this.a = a
    this.db = db
    this.auth = auth
  }
  async request(
    path: string,
    method = 'GET',
    body?: unknown,
    extra: Record<string, string> = {},
    retry = true,
  ): Promise<any> {
    const { a } = this,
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
    const token = await this.auth.token(this.db, a)
    const response = await (this.auth.config.fetch ?? fetch)(url, {
      method,
      redirect: 'error',
      signal: AbortSignal.timeout(20000),
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
        ...(a.provider === 'outlook' ? { Prefer: 'IdType="ImmutableId"' } : {}),
        ...extra,
      },
      body: JSON.stringify(body),
    })
    if (response.status === 401 && retry && method === 'GET') {
      a.grant!.expires = 0
      return this.request(path, method, body, extra, false)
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
      a.backoff = Date.now() + 1000 * (Number(response.headers.get('Retry-After')) || 60)
      this.db.save(a)
      throw new MailError('throttled', 'Provider limit reached. Retry later.', 429)
    }
    if (!response.ok)
      throw new MailError('provider', 'The provider could not complete this action.', response.status)
    const text = await response.text()
    return text ? JSON.parse(text) : {}
  }
}
