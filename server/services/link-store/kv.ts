import type { H3Event } from 'h3'
import type { Link } from '#shared/schemas/link'
import { parseLegacyKvLink } from '#shared/schemas/link'
import { getExpiration } from '../../utils/time'

// Bounds how long an outdated entry is served when KV refuses both the write and the deletes.
// shortcut: costs one KV write per visited link per day (free plan: 1,000 writes a day), raise it when about 1,000 links are visited daily.
const LINK_CACHE_MAX_AGE_SECONDS = 86_400
/** KV rejects a write that expires sooner than this. */
const KV_MIN_EXPIRATION_SECONDS = 60

export interface LegacyKvLinkResult {
  link: Link | null
  metadata: Record<string, unknown> | null
}

function isActiveExpiration(expiration: number | null | undefined): boolean {
  return expiration === null || expiration === undefined || expiration > Math.floor(Date.now() / 1000)
}

function logCacheError(operation: string, slug: string, error: unknown): void {
  console.error({
    event: 'link_cache.operation.failed',
    operation,
    slug,
    error: error instanceof Error ? error.message : String(error),
  })
}

export async function readLegacyKvLink(event: H3Event, slug: string, cacheTtl?: number): Promise<LegacyKvLinkResult> {
  const result = await event.context.cloudflare.env.KV.getWithMetadata(`link:${slug}`, { type: 'json', cacheTtl })
  const parsed = parseLegacyKvLink(result.value, slug)
  const metadata = result.metadata as Record<string, unknown> | null
  const metadataExpiration = typeof metadata?.expiration === 'number' ? metadata.expiration : undefined

  if (!parsed.success)
    return { link: null, metadata }

  const effectiveExpiration = metadataExpiration ?? parsed.data.expiration
  if (!isActiveExpiration(effectiveExpiration))
    return { link: null, metadata }

  return { link: parsed.data, metadata }
}

/** Resolves to false when nothing was written, so an older entry may still be there. */
export async function putLinkCache(event: H3Event, link: Link, effectiveExpiresAt?: number | null): Promise<boolean> {
  const now = Math.floor(Date.now() / 1000)
  const linkExpiration = effectiveExpiresAt === undefined ? getExpiration(event, link.expiration) : effectiveExpiresAt
  const expiration = Math.min(linkExpiration ?? Infinity, now + LINK_CACHE_MAX_AGE_SECONDS)
  // `<=`: the clock may tick before KV compares.
  if (expiration <= now + KV_MIN_EXPIRATION_SECONDS)
    return false
  try {
    await event.context.cloudflare.env.KV.put(`link:${link.slug}`, JSON.stringify(link), { expiration })
    return true
  }
  catch (error) {
    logCacheError('put', link.slug, error)
    return false
  }
}

export async function deleteLinkCache(event: H3Event, slug: string): Promise<void> {
  const { KV } = event.context.cloudflare.env
  try {
    await KV.delete(`link:${slug}`).catch(async (error) => {
      console.warn({ event: 'link_cache.delete.retried', slug, error: error instanceof Error ? error.message : String(error) })
      // KV limits writes to one key to one per second, so the second try waits that long.
      await new Promise(resolve => setTimeout(resolve, 1000))
      await KV.delete(`link:${slug}`)
    })
  }
  catch (error) {
    logCacheError('delete', slug, error)
  }
}

export function isActiveLinkExpiration(expiration: number | null | undefined): boolean {
  return isActiveExpiration(expiration)
}
