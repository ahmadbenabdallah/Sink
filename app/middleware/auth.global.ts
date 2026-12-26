import type { VerifyResponse } from '@/types'

export default defineNuxtRouteMiddleware(async (to, from) => {
  if (import.meta.server)
    return

  if (!to.path.startsWith('/dashboard'))
    return

  const { setAuthSession, clearAuthSession } = useAuthSession()

  try {
    const response = await useAPI<VerifyResponse>('/api/verify')
    setAuthSession(response)

    if (to.path === '/dashboard/login')
      return navigateTo('/dashboard')
  }
  catch (error) {
    const unauthorized = getHttpErrorStatus(error) === 401
    if (unauthorized)
      clearAuthSession()
    if (to.path === '/dashboard/login')
      return
    if (unauthorized)
      // A full page load, so an expired Cloudflare Access session goes back through Access.
      return navigateTo('/dashboard/login', { external: true })

    return createError({
      statusCode: 503,
      // Nuxt shows any error on the first load; later, only a fatal one replaces the page (or login form) in use.
      fatal: to.path !== from.path && from.path !== '/dashboard/login',
      data: { messageKey: 'dashboard.unreachable' },
    })
  }
})
