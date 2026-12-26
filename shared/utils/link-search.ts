import type { LinkSearchItem } from '../types/link'
import { parseURL, stringifyParsedURL } from 'ufo'

export const LINK_SEARCH_KEYWORD_MAX_BYTES = 48

/** The one lookup a search text stands for, as the query parameter of `/api/link/search`. */
export type LinkSearchSelector = { slug: string } | { url: string } | { q: string }

export interface LinkSearchResolverOptions {
  /** Addresses that serve this instance's short links. Blank or malformed entries are ignored. */
  origins: string[]
  slugRegex: RegExp
  reserveSlug: string[]
}

/** D1 refuses LIKE patterns over 50 bytes, two of them the wildcards, so the escaped text is counted. */
export function isWithinLinkSearchKeywordLimit(value: string): boolean {
  const escaped = value.toLowerCase().replace(/[!%_]/g, '!$&')
  return new TextEncoder().encode(escaped).length <= LINK_SEARCH_KEYWORD_MAX_BYTES
}

export function stripUrlQuery(url: string): string | undefined {
  const trimmed = url.trim()
  return URL.canParse(trimmed) ? stringifyParsedURL({ ...parseURL(trimmed), search: '' }) : undefined
}

function parseHttpUrl(value: string): URL | undefined {
  return /^https?:\/\/\S+$/i.test(value) && URL.canParse(value) ? new URL(value) : undefined
}

export function createLinkSearchResolver({ origins, slugRegex, reserveSlug }: LinkSearchResolverOptions) {
  const ownHosts = new Set(origins.map(origin => parseHttpUrl(origin.trim())?.host).filter(Boolean))
  const reserved = new Set(reserveSlug.map(slug => slug.toLowerCase()))

  function isSearchableSlug(slug: string): boolean {
    return slugRegex.test(slug) && !reserved.has(slug.toLowerCase())
  }

  function ownShortLinkSlug(query: string): string | undefined {
    const parsed = parseHttpUrl(/^[a-z][a-z\d+.-]*:\/\//i.test(query) ? query : `https://${query}`)
    if (!parsed || parsed.username || parsed.password || !ownHosts.has(parsed.host))
      return undefined

    const slug = parsed.pathname.replace(/^\/|\/$/g, '')
    return isSearchableSlug(slug) ? slug : undefined
  }

  return function resolveLinkSearchSelector(rawQuery: string): LinkSearchSelector | undefined {
    const query = rawQuery.trim()
    if (!query)
      return undefined

    const ownSlug = ownShortLinkSlug(query)
    if (ownSlug)
      return { slug: ownSlug }
    if (isWithinLinkSearchKeywordLimit(query))
      return { q: query }
    // Too long for a keyword search, which the server would refuse: only an exact lookup can answer.
    if (isSearchableSlug(query))
      return { slug: query }
    if (parseHttpUrl(query))
      return { url: query }
    return { q: query }
  }
}

/** Whether the server would return this link for the selector, for keeping shown results in step with edits. */
export function matchesLinkSearchSelector(link: LinkSearchItem, selector: LinkSearchSelector | undefined): boolean {
  if (!selector)
    return false
  if ('slug' in selector)
    return link.slug === selector.slug || link.slug === selector.slug.toLowerCase()
  if ('url' in selector)
    return stripUrlQuery(link.url) === stripUrlQuery(selector.url)

  const keyword = selector.q.toLocaleLowerCase()
  return [link.slug, link.url, link.comment, ...(link.tags ?? [])]
    .some(value => value?.toLocaleLowerCase().includes(keyword))
}
