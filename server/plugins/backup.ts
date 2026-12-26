/// <reference path="../../worker-configuration.d.ts" />

import { describeFailure } from '../services/mcp/failure'

export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook('cloudflare:scheduled', async (event) => {
    if (isAnalyticsExportRun(event))
      return
    const config = useRuntimeConfig()

    if (config.disableAutoBackup) {
      console.info('[backup] Auto backup is disabled by configuration')
      return
    }

    const env = event.env as Cloudflare.Env
    try {
      await backupLinksToR2(env)
    }
    catch (error) {
      // Nitro runs the cron hooks in series: a rejection here would skip the jobs after this one.
      console.error({ event: 'backup.scheduled_failed', ...describeFailure(error) })
    }
  })
})
