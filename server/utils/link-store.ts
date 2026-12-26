import type { H3Event } from 'h3'
import type { Link } from '#shared/schemas/link'
import type { LinkSearchItem, LinkStatus } from '#shared/types/link'
import type { ExpectedLinkVersion, LinkFilterOptions, ListLinksOptions, ListLinksResult, SearchLinksOptions } from '../services/link-store/d1'
import { getRequestHost, getRequestProtocol } from 'h3'
import {
  d1CountLinks,
  d1CreateLink,
  d1CreateLinks,
  d1DeleteLink,
  d1GetActiveLink,
  d1GetActiveLinkVersions,
  d1GetAnyLink,
  d1GetLinksBySlugs,
  d1GetLinkWithMetadata,
  d1HasActiveLinkVersion,
  d1IterateAllLinks,
  d1ListLinkKeys,
  d1ListLinks,
  d1ListTags,
  d1SearchLinks,
  d1UpdateLink,
} from '../services/link-store/d1'
import { deleteLinkCache, isActiveLinkExpiration, putLinkCache, readLegacyKvLink } from '../services/link-store/kv'
import { insertMigratedKvLink } from '../services/link-store/migration'
import { levelAllows } from '../services/mcp/levels'
import { normalizeLinkPasswordForStorage } from './link-password'

export function normalizeSlug(event: H3Event, slug: string): string {
  const { caseSensitive } = useRuntimeConfig(event)
  return caseSensitive ? slug : slug.toLowerCase()
}

export function buildShortLink(event: H3Event, slug: string): string {
  return `${getRequestProtocol(event)}://${getRequestHost(event)}/${slug}`
}

/** Resolves to false when nothing was cached, so an older entry may still be there. */
async function writeThroughCache(event: H3Event, link: Link, effectiveExpiresAt?: number | null): Promise<boolean> {
  if (!await putLinkCache(event, link, effectiveExpiresAt))
    return false
  if (!await d1HasActiveLinkVersion(event, link))
    await deleteLinkCache(event, link.slug)
  return true
}

export async function getLink(event: H3Event, slug: string, cacheTtl?: number): Promise<Link | null> {
  const cached = await readLegacyKvLink(event, slug, cacheTtl)
  if (cached.link)
    return cached.link

  const stored = await d1GetActiveLink(event, slug, { requireCompletedMigration: true })
  if (!stored)
    return null
  // A failed write needs no delete here: there was no usable entry, and redirects must not use up the daily delete limit.
  // A failed check after the write does: the entry is there and nothing confirmed it.
  const refill = writeThroughCache(event, stored.link, stored.effectiveExpiresAt).then(() => {}, async (error: unknown) => {
    console.error({ event: 'link_cache.operation.failed', operation: 'read-through', slug, error: error instanceof Error ? error.message : String(error) })
    await deleteLinkCache(event, slug)
  })
  // The visitor does not wait for the cache.
  const { context } = event.context.cloudflare
  if (context)
    context.waitUntil(refill)
  else
    await refill
  return stored.link
}

export async function getAuthoritativeLink(event: H3Event, slug: string): Promise<Link | null> {
  return (await d1GetActiveLink(event, slug))?.link ?? null
}

export async function getAnyAuthoritativeLink(event: H3Event, slug: string): Promise<Link | null> {
  return await d1GetAnyLink(event, slug)
}

export async function getLinkWithMetadata(event: H3Event, slug: string): Promise<{ link: Link | null, metadata: Record<string, unknown> | null }> {
  return await d1GetLinkWithMetadata(event, slug)
}

export async function createLink(event: H3Event, link: Link): Promise<boolean> {
  // Creating over an expired link replaces it, which an MCP caller below `full` may not do.
  const { mcpCaller } = event.context
  if (mcpCaller && !levelAllows(mcpCaller.level, 'full') && await d1GetAnyLink(event, link.slug))
    return false

  const result = await d1CreateLink(event, link)
  if (!result.created)
    return false
  // No delete when nothing was cached: a create-level connector could repeat it until the daily delete limit is used up.
  await writeThroughCache(event, link, result.effectiveExpiresAt)
  return true
}

export type CreateLinksResult = { created: boolean } | { error: unknown }

async function writeThroughCaches(event: H3Event, links: { link: Link, effectiveExpiresAt: number | null }[]): Promise<void> {
  const cached = (await Promise.all(links.map(async ({ link, effectiveExpiresAt }) => {
    if (!isActiveLinkExpiration(effectiveExpiresAt)) {
      await deleteLinkCache(event, link.slug)
      return null
    }
    return await putLinkCache(event, link, effectiveExpiresAt) ? link : null
  }))).filter(link => link !== null)
  const currentSlugs = await d1GetActiveLinkVersions(event, cached)
  await Promise.all(cached.map(async (link) => {
    if (!currentSlugs.has(link.slug))
      await deleteLinkCache(event, link.slug)
  }))
}

export async function createLinks(event: H3Event, links: Link[]): Promise<CreateLinksResult[]> {
  let results: Awaited<ReturnType<typeof d1CreateLinks>>
  try {
    results = await d1CreateLinks(event, links)
  }
  catch {
    const fallbackResults: CreateLinksResult[] = []
    for (const link of links) {
      try {
        fallbackResults.push({ created: await createLink(event, link) })
      }
      catch (error) {
        fallbackResults.push({ error })
      }
    }
    return fallbackResults
  }

  const successful = results.flatMap((result, index) => result.created ? [{ link: links[index]!, effectiveExpiresAt: result.effectiveExpiresAt }] : [])
  try {
    await writeThroughCaches(event, successful)
  }
  catch (error) {
    console.error({
      event: 'link_cache.operation.failed',
      operation: 'bulk-write-through',
      slugs: successful.map(item => item.link.slug),
      error: error instanceof Error ? error.message : String(error),
    })
    await Promise.all(successful.map(item => deleteLinkCache(event, item.link.slug)))
  }
  return results.map(result => ({ created: result.created }))
}

export async function migrateKvLink(event: H3Event, link: Link, effectiveExpiresAt?: number): Promise<boolean> {
  // Legacy KV links may hold plaintext passwords; D1 only ever stores hashes.
  const migrated = link.password
    ? { ...link, password: await normalizeLinkPasswordForStorage(link.password) }
    : link
  return await insertMigratedKvLink(event, migrated, effectiveExpiresAt)
}

export async function updateLink(event: H3Event, link: Link, expected?: ExpectedLinkVersion): Promise<boolean> {
  const result = await d1UpdateLink(event, link, expected)
  if (!result.updated)
    return false
  // Unlike a create, an update leaves an entry that is now wrong, so it is removed when nothing replaced it.
  if (!await writeThroughCache(event, link, result.effectiveExpiresAt))
    await deleteLinkCache(event, link.slug)
  return true
}

/** Resolves to whether a link was there to delete. The cache entry is cleared either way. */
export async function deleteLink(event: H3Event, slug: string): Promise<boolean> {
  const deleted = await d1DeleteLink(event, slug)
  await deleteLinkCache(event, slug)
  return deleted
}

export async function listLinkKeys(event: H3Event, options: { tag?: string, status: LinkStatus }) {
  return await d1ListLinkKeys(event, options)
}

export async function getLinksBySlugs(event: H3Event, slugs: string[]): Promise<Link[]> {
  return await d1GetLinksBySlugs(event, slugs)
}

export async function listLinks(event: H3Event, options: ListLinksOptions): Promise<ListLinksResult> {
  return await d1ListLinks(event, options)
}

export function iterateAllAuthoritativeLinks(env: Cloudflare.Env): AsyncIterable<Link> {
  return d1IterateAllLinks(env)
}

export async function searchLinks(event: H3Event, options: SearchLinksOptions): Promise<LinkSearchItem[]> {
  return await d1SearchLinks(event, options)
}

export async function countLinks(event: H3Event, options: LinkFilterOptions): Promise<number> {
  return await d1CountLinks(event, options)
}

export async function listTags(event: H3Event): Promise<{ name: string, count: number }[]> {
  return await d1ListTags(event)
}
