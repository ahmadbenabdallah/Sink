import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { getHttpErrorStatus } from '../../app/utils/http-error'

const { nuxtApp, useAPI, setAuthSession, clearAuthSession } = vi.hoisted(() => ({
  nuxtApp: { isHydrating: false },
  useAPI: vi.fn(),
  setAuthSession: vi.fn(),
  clearAuthSession: vi.fn(),
}))

vi.stubGlobal('defineNuxtRouteMiddleware', (middleware: unknown) => middleware)
vi.stubGlobal('navigateTo', (path: string, options?: object) => options ? { path, ...options } : path)
vi.stubGlobal('createError', (input: object) => input)
vi.stubGlobal('useNuxtApp', () => nuxtApp)
vi.stubGlobal('useAuthSession', () => ({ setAuthSession, clearAuthSession }))
vi.stubGlobal('useAPI', useAPI)
vi.stubGlobal('getHttpErrorStatus', getHttpErrorStatus)

const { default: middleware } = await import('../../app/middleware/auth.global')

// On the first load Nuxt replays the current route, so `from` equals `to`.
function navigate(to: string, from = to) {
  return (middleware as unknown as (to: { path: string }, from: { path: string }) => Promise<unknown>)({ path: to }, { path: from })
}

describe('auth middleware', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    nuxtApp.isHydrating = false
  })

  afterAll(() => {
    vi.unstubAllGlobals()
  })

  it('stores the session of a verified user and lets the navigation through', async () => {
    const session = { authMethod: 'site-token' }
    useAPI.mockResolvedValueOnce(session)

    expect(await navigate('/dashboard/links')).toBeUndefined()
    expect(setAuthSession).toHaveBeenCalledExactlyOnceWith(session)
    expect(clearAuthSession).not.toHaveBeenCalled()
  })

  it('sends a signed-in user from the login page to the dashboard', async () => {
    useAPI.mockResolvedValueOnce({ authMethod: 'site-token' })

    expect(await navigate('/dashboard/login')).toBe('/dashboard')
  })

  it('reloads a 401 into the login page, so Cloudflare Access can sign the user in again, and clears the session', async () => {
    useAPI.mockRejectedValueOnce({ status: 401 })

    expect(await navigate('/dashboard/links')).toEqual({ path: '/dashboard/login', external: true })
    expect(clearAuthSession).toHaveBeenCalledOnce()
  })

  it('shows the login page on a 401 there', async () => {
    useAPI.mockRejectedValueOnce({ status: 401 })

    expect(await navigate('/dashboard/login')).toBeUndefined()
    expect(clearAuthSession).toHaveBeenCalledOnce()
  })

  describe.each([
    ['a 500', { status: 500 }],
    ['a 429', { status: 429 }],
    ['a network error', new TypeError('Failed to fetch')],
  ])('on %s', (_name, failure) => {
    beforeEach(() => {
      useAPI.mockRejectedValueOnce(failure)
    })

    it('reports the dashboard as unreachable on the first load and keeps the session', async () => {
      nuxtApp.isHydrating = true
      expect(await navigate('/dashboard/links')).toMatchObject({
        statusCode: 503,
        data: { messageKey: 'dashboard.unreachable' },
      })
      expect(clearAuthSession).not.toHaveBeenCalled()
    })

    it('shows the error page when moving to another page', async () => {
      expect(await navigate('/dashboard/analysis', '/dashboard/links')).toMatchObject({ statusCode: 503, fatal: true })
      expect(clearAuthSession).not.toHaveBeenCalled()
    })

    // An error would reject the router call, which the callers changing a filter do not await.
    it('cancels a query change without an error', async () => {
      expect(await navigate('/dashboard/links', '/dashboard/links')).toBe(false)
      expect(clearAuthSession).not.toHaveBeenCalled()
    })

    // A fatal error would replace the login form.
    it('leaves the login form up after a login', async () => {
      expect(await navigate('/dashboard', '/dashboard/login')).toMatchObject({ fatal: false })
    })

    it('still shows the login page', async () => {
      expect(await navigate('/dashboard/login')).toBeUndefined()
      expect(clearAuthSession).not.toHaveBeenCalled()
    })
  })
})
