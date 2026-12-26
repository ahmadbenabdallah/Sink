import { describeFailure } from '../services/mcp/failure'

export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook('cloudflare:scheduled', async (event) => {
    if (isAnalyticsExportRun(event))
      return
    const env = event.env as Cloudflare.Env & Record<string, unknown>
    const retentionDays = env.NUXT_EXPIRED_LINK_RETENTION_DAYS ?? useRuntimeConfig().expiredLinkRetentionDays
    try {
      await cleanupExpiredLinks(env, retentionDays)
    }
    catch (error) {
      // Nitro runs the cron hooks in series: a rejection here would skip the jobs after this one.
      console.error({ event: 'link_cleanup.scheduled_failed', ...describeFailure(error) })
    }
  })
})
