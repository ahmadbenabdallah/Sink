import type { DashboardLink, DashboardLinkFormData } from '@/types/dashboard-links'
import { isMaskedLinkPassword } from '#shared/utils/link-password'
import { isWebUrl } from '#shared/utils/web-url'
import { date2unix, unix2date } from './time'

export type LinkUrlValidationError
  = | { kind: 'required' }
    | { kind: 'invalid' }
    | { kind: 'too_long', length: number }

export interface LinkSlugValidationError { kind: 'required' | 'invalid' | 'too_long' }

const LINK_SLUG_MAX_LENGTH = 2048

/** Mirrors `SlugSchema` (trim, max length, pattern) but returns a kind the form can translate. */
export function getLinkSlugValidationError(value: unknown, pattern: RegExp): LinkSlugValidationError | undefined {
  const slug = typeof value === 'string' ? value.trim() : ''
  if (!slug)
    return { kind: 'required' }
  if (slug.length > LINK_SLUG_MAX_LENGTH)
    return { kind: 'too_long' }

  return pattern.test(slug) ? undefined : { kind: 'invalid' }
}

export function getLinkUrlValidationError(
  value: unknown,
  maxUrlLength: number,
  optional = false,
): LinkUrlValidationError | undefined {
  if (typeof value !== 'string')
    return { kind: 'invalid' }

  const url = value.trim()
  if (!url)
    return optional ? undefined : { kind: 'required' }
  if (url.length > maxUrlLength)
    return { kind: 'too_long', length: url.length }

  // The server takes only http and https targets.
  return isWebUrl(url) ? undefined : { kind: 'invalid' }
}

/** First URL error among the geo routes. A row whose URL is still empty is valid; submit drops it. */
export function getGeoRoutesUrlValidationError(
  routes: { url: string }[],
  maxUrlLength: number,
): LinkUrlValidationError | undefined {
  for (const route of routes) {
    const error = getLinkUrlValidationError(route.url, maxUrlLength, true)
    if (error)
      return error
  }
  return undefined
}

/** The accordion section of the link editor that holds each validated advanced field. */
const ADVANCED_FIELD_SECTIONS = {
  password: 'link_settings',
  title: 'og',
  description: 'og',
  image: 'og',
  google: 'device',
  apple: 'device',
  geo: 'geo',
} as const

export type AdvancedLinkField = keyof typeof ADVANCED_FIELD_SECTIONS

/** Sections holding at least one invalid field; the editor opens them so the messages are visible. */
export function getInvalidAdvancedSections(hasError: (field: AdvancedLinkField) => boolean): string[] {
  const fields = Object.keys(ADVANCED_FIELD_SECTIONS) as AdvancedLinkField[]
  return [...new Set(fields.filter(hasError).map(field => ADVANCED_FIELD_SECTIONS[field]))]
}

export function createLinkFormInitialValues(link: Partial<DashboardLink>): DashboardLinkFormData {
  return {
    url: link.url ?? '',
    slug: link.slug ?? '',
    comment: link.comment ?? '',
    tags: link.tags ?? [],
    expiration: link.expiration ? unix2date(link.expiration) : undefined,
    google: link.google ?? '',
    apple: link.apple ?? '',
    title: link.title ?? '',
    description: link.description ?? '',
    image: link.image ?? '',
    cloaking: link.cloaking ?? false,
    redirectWithQuery: link.redirectWithQuery ?? false,
    proxy: link.proxy ?? false,
    password: link.password ?? '',
    unsafe: link.unsafe ?? false,
    geo: link.geo ? Object.entries(link.geo).map(([country, url]) => ({ country, url })) : [],
  }
}

/** The mask is never editable text, so typing cannot mix with it; the editor shows it as the placeholder. */
export function getLinkPasswordInputValue(password: string): string {
  return isMaskedLinkPassword(password) ? '' : password
}

/** Typing nothing keeps a stored password: the server trims, so blank text would silently clear it. */
export function resolveLinkPasswordInput(input: string, storedPassword: string): string {
  return isMaskedLinkPassword(storedPassword) && !input.trim() ? storedPassword : input
}

export function normalizeLinkFormSubmitPayload(value: DashboardLinkFormData, isEdit: boolean) {
  const geo: Record<string, string> = {}
  value.geo?.forEach((route) => {
    const country = route.country.trim().toUpperCase()
    const url = route.url.trim()
    if (country && url)
      geo[country] = url
  })

  let password: string | undefined = value.password
  if (isMaskedLinkPassword(password) || (!isEdit && password === ''))
    password = undefined

  return {
    url: value.url,
    slug: value.slug,
    comment: value.comment || undefined,
    tags: value.tags,
    expiration: value.expiration ? date2unix(value.expiration, 'end') : undefined,
    google: value.google || undefined,
    apple: value.apple || undefined,
    title: value.title || undefined,
    description: value.description || undefined,
    image: value.image || undefined,
    // Exclusivity is enforced by the visible switches; a hidden stored proxy must not rewrite cloaking.
    cloaking: value.cloaking,
    redirectWithQuery: value.redirectWithQuery,
    proxy: value.proxy,
    password,
    unsafe: isEdit ? value.unsafe : value.unsafe || undefined,
    geo: Object.keys(geo).length > 0 ? geo : undefined,
  }
}
