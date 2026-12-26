import { describeFailure } from '../services/mcp/failure'

export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook('cloudflare:scheduled', async (event) => {
    if (isAnalyticsExportRun(event))
      return
    try {
      await rehashPlaintextLinkPasswords(event.env as Cloudflare.Env)
    }
    catch (error) {
      console.error({ event: 'link_password_rehash.scheduled_failed', ...describeFailure(error) })
    }
  })
})
