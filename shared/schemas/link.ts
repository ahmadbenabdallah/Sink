import { customAlphabet } from 'nanoid'
import { z } from 'zod'
import { LINK_PASSWORD_MASK_PREFIX } from '../utils/link-password'
import { isWithinLinkSearchKeywordLimit, LINK_SEARCH_KEYWORD_MAX_BYTES } from '../utils/link-search'

const { slugRegex, reserveSlug } = useAppConfig()

// The shared layer does not receive `app/app.config.ts` types, so annotate what it reads.
const reservedSlugs = new Set((reserveSlug as string[]).map(slug => slug.toLowerCase()))

const slugDefaultLength = +useRuntimeConfig().public.slugDefaultLength
const configuredMaxUrlLength = Number(useRuntimeConfig().public.maxUrlLength)
const MIN_CONFIGURED_URL_LENGTH = 256
// Leaves room under Cloudflare's 128 KB response-header limit after URL encoding.
const MAX_CONFIGURED_URL_LENGTH = 24_000

if (!Number.isSafeInteger(configuredMaxUrlLength)
  || configuredMaxUrlLength < MIN_CONFIGURED_URL_LENGTH
  || configuredMaxUrlLength > MAX_CONFIGURED_URL_LENGTH) {
  throw new Error(
    `NUXT_PUBLIC_MAX_URL_LENGTH must be an integer between ${MIN_CONFIGURED_URL_LENGTH} and ${MAX_CONFIGURED_URL_LENGTH}`,
  )
}

export const MAX_URL_LENGTH = configuredMaxUrlLength

const SLUG_MAX_LENGTH = 2048

/** Maximum lengths of the free-text link fields. The dashboard form validates against the same numbers. */
export const LINK_TEXT_MAX_LENGTH = {
  comment: 2048,
  title: 256,
  description: 2048,
  // Longest path `server/api/upload/image.post.ts` returns: `/_assets/images/<slug>/<10-char id>.<ext>`,
  // where the longest extension is `jpeg`.
  image: '/_assets/images/'.length + SLUG_MAX_LENGTH + '/0123456789.jpeg'.length,
  password: 128,
} as const

export const nanoid = (length: number = slugDefaultLength) => customAlphabet('23456789abcdefghjkmnpqrstuvwxyz', length)

/**
 * New link targets must be web addresses. A `javascript:` or `data:` target runs
 * as script on this origin when the cloaking page frames it or the dashboard
 * links to it. Stored links keep the lenient rule, so links written before this
 * check stay readable, exportable and deletable.
 */
const WEB_URL_RULE = { protocol: /^https?$/, message: 'URL must be a complete http:// or https:// address' }
const StoredTargetSchema = z.string().trim().url().max(MAX_URL_LENGTH)
const WebTargetSchema = z.string().trim().url(WEB_URL_RULE).max(MAX_URL_LENGTH)

// Every two-letter code. More distinct keys than this means some are invalid.
const MAX_GEO_ROUTES = 26 * 26

function geoSchema(target: z.ZodString) {
  return z.preprocess((value, ctx) => {
    if (!value || typeof value !== 'object' || Array.isArray(value))
      return value

    const geo = Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, url]) => [key.trim().toUpperCase(), url]),
    )
    if (Object.keys(geo).length > MAX_GEO_ROUTES) {
      ctx.addIssue({ code: 'custom', message: `Geo routing rules must not exceed ${MAX_GEO_ROUTES} entries` })
      return z.NEVER
    }
    return geo
  }, z.record(z.string().trim().regex(/^[A-Z]{2}$/), target))
}

/** Tags without the default, for contracts where an omitted list must stay omitted. */
export const TagsFieldSchema = z.preprocess((value) => {
  if (!Array.isArray(value))
    return value
  return [...new Set(value.map(tag => typeof tag === 'string' ? tag.trim().toLowerCase() : tag))]
}, z.array(z.string().min(1).max(32)).max(10))

const TagsSchema = TagsFieldSchema.default([])

export const LinkPasswordSchema = z.string().trim().min(1).max(LINK_TEXT_MAX_LENGTH.password).refine(
  password => !password.startsWith(LINK_PASSWORD_MASK_PREFIX),
  'masked password cannot be submitted',
).describe('Password protection for the link.')

export const EditLinkPasswordSchema = z.string().trim().max(LINK_TEXT_MAX_LENGTH.password).refine(
  password => !password.startsWith(LINK_PASSWORD_MASK_PREFIX),
  'masked password cannot be submitted',
).optional().describe('Password protection for the link. An empty string clears it; omitting keeps the stored one.')

const IdSchema = z.string().trim().min(1).max(26)
function urlSchema(url: { message: string, protocol?: RegExp }) {
  return z.string()
    .trim()
    .min(1, 'URL is required')
    .max(MAX_URL_LENGTH, `URL must not exceed ${MAX_URL_LENGTH} characters`)
    .url(url)
}
export const UrlSchema = urlSchema({ message: 'URL format is invalid' })
// One check, so a malformed URL reports one issue, not two.
export const WebUrlSchema = urlSchema(WEB_URL_RULE)
export const SlugSchema = z.string().trim().max(SLUG_MAX_LENGTH).regex(new RegExp(slugRegex as RegExp))
// `server/middleware/1.redirect.ts` skips reserved slugs before it looks a link up, so a
// link written to one never redirects. Reject them where new links come in, and compare
// case-insensitively because write paths lowercase the slug unless `caseSensitive` is set.
// Never apply this to stored or legacy KV records: links written before this check must
// stay readable, exportable, and deletable.
export const NewSlugSchema = SlugSchema.refine(
  slug => !reservedSlugs.has(slug.toLowerCase()),
  'slug is reserved',
)
const TimestampSchema = z.number().int().safe()
const ExpirationSchema = TimestampSchema.refine(expiration => expiration > Math.floor(Date.now() / 1000), {
  message: 'expiration must be greater than current time',
  path: ['expiration'],
})

/** The writable link fields. Descriptions carry into the generated MCP tool schemas. */
export const LinkFieldsSchema = z.object({
  url: WebUrlSchema.describe('The target URL. http or https only.'),
  slug: SlugSchema.describe('The slug identifying the short link.'),
  comment: z.string().trim().max(LINK_TEXT_MAX_LENGTH.comment).optional().describe('Optional internal note.'),
  expiration: ExpirationSchema.optional().describe('Unix seconds. Must be in the future.'),
  title: z.string().trim().max(LINK_TEXT_MAX_LENGTH.title).optional().describe('Overrides the title in the link preview.'),
  description: z.string().trim().max(LINK_TEXT_MAX_LENGTH.description).optional().describe('Overrides the description in the link preview.'),
  image: z.string().trim().max(LINK_TEXT_MAX_LENGTH.image).optional().describe('Overrides the image in the link preview.'),
  apple: WebTargetSchema.optional().describe('Apple App Store redirect URL. http or https only.'),
  google: WebTargetSchema.optional().describe('Google Play Store redirect URL. http or https only.'),
  cloaking: z.boolean().optional().describe('Mask the destination URL behind the short link.'),
  redirectWithQuery: z.boolean().optional().describe('Append incoming query parameters to the destination URL.'),
  proxy: z.boolean().optional().describe('Reverse-proxy the destination instead of redirecting.'),
  password: LinkPasswordSchema.optional(),
  unsafe: z.boolean().optional().describe('Show a warning page before redirecting.'),
  geo: geoSchema(WebTargetSchema).optional().describe('Geo-routing rules mapping a two-letter country code to an http or https URL.'),
  tags: TagsSchema.describe('Up to 10 normalized link tags, each 1-32 characters.'),
})

export const CreateLinkSchema = LinkFieldsSchema.extend({
  id: IdSchema.default(nanoid(10)),
  slug: NewSlugSchema.default(nanoid()),
  createdAt: TimestampSchema.default(() => Math.floor(Date.now() / 1000)),
  updatedAt: TimestampSchema.default(() => Math.floor(Date.now() / 1000)),
})

export const EditLinkSchema = LinkFieldsSchema.extend({
  password: EditLinkPasswordSchema,
})

export const ImportLinkSchema = LinkFieldsSchema.extend({
  slug: NewSlugSchema,
  id: z.preprocess(value => typeof value === 'string' && !value.trim() ? undefined : value, IdSchema.optional()),
  createdAt: TimestampSchema.optional(),
  updatedAt: TimestampSchema.optional(),
  expiration: TimestampSchema.optional(),
})

export const StoredLinkSchema = LinkFieldsSchema.extend({
  url: UrlSchema,
  apple: StoredTargetSchema.optional(),
  google: StoredTargetSchema.optional(),
  geo: geoSchema(StoredTargetSchema).optional(),
  id: IdSchema,
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
  expiration: TimestampSchema.optional(),
})

const LinkKeywordSchema = z.string().trim().refine(
  isWithinLinkSearchKeywordLimit,
  { message: `Search query must not exceed ${LINK_SEARCH_KEYWORD_MAX_BYTES} UTF-8 bytes` },
).describe(`Case-insensitive substring matched against slug, URL, comment, or tag. Limited to ${LINK_SEARCH_KEYWORD_MAX_BYTES} UTF-8 bytes.`)

const LinkTagFilterSchema = z.string().trim().toLowerCase().min(1).max(32).describe('Exact tag match, normalized to lowercase.')
const LinkStatusFilterSchema = z.enum(['active', 'expired', 'all']).default('active')
const LinkQueryLimitSchema = z.coerce.number().int().min(1).max(1000).default(20).describe('Maximum number of results, 1-1000.')

/** Read contracts shared by the REST link routes and the MCP link tools. */
export const LinkFilterQuerySchema = z.object({
  q: LinkKeywordSchema.optional(),
  slug: z.string().trim().min(1).max(SLUG_MAX_LENGTH).optional().describe('Short link slug matched as a whole.'),
  url: z.string().trim().url().max(MAX_URL_LENGTH).optional().describe('Target URL matched exactly.'),
  tag: LinkTagFilterSchema.optional(),
  status: LinkStatusFilterSchema,
})

export const SearchLinksQuerySchema = LinkFilterQuerySchema.extend({
  limit: LinkQueryLimitSchema,
})

/** POST /api/link/search body: an exact URL match kept out of the query string. */
export const ExactUrlSearchSchema = SearchLinksQuerySchema
  .pick({ url: true, limit: true })
  .extend({ url: UrlSchema.describe('Normalized target URL to match exactly.') })

export const ListLinksQuerySchema = z.object({
  limit: LinkQueryLimitSchema,
  cursor: z.string().trim().max(1024).optional().describe('Pagination cursor returned by a previous call.'),
  sort: z.enum(['az', 'za', 'newest', 'oldest']).default('newest'),
  tag: LinkTagFilterSchema.optional(),
  status: LinkStatusFilterSchema,
})

export const LinkSlugQuerySchema = z.object({
  slug: z.string().trim().min(1).max(2048),
})

export const DeleteLinkSchema = z.object({
  slug: SlugSchema.min(1),
})

export function parseLegacyKvLink(value: unknown, slug: string) {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    return StoredLinkSchema.safeParse(value)

  const link = value as Record<string, unknown>
  const now = Math.floor(Date.now() / 1000)
  const isEmpty = (field: unknown) => field === undefined || field === null || (typeof field === 'string' && !field.trim())
  return StoredLinkSchema.safeParse({
    ...link,
    id: isEmpty(link.id) ? nanoid(10)() : link.id,
    slug: isEmpty(link.slug) ? slug : link.slug,
    createdAt: isEmpty(link.createdAt) ? now : link.createdAt,
    updatedAt: isEmpty(link.updatedAt) ? now : link.updatedAt,
  })
}

export type Link = z.infer<typeof StoredLinkSchema>
export type EditLink = z.infer<typeof EditLinkSchema>

export interface ExportData {
  version: string
  exportedAt: string
  count: number
  links: Link[]
  cursor?: string
  list_complete: boolean
}
