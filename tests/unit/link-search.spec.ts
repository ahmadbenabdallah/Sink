import { describe, expect, it } from 'vitest'
import {
  createLinkSearchResolver,
  isWithinLinkSearchKeywordLimit,
  matchesLinkSearchSelector,
  stripUrlQuery,
} from '../../shared/utils/link-search'

const resolve = createLinkSearchResolver({
  origins: ['http://localhost:7465', 'https://example.com', ' https://go.example.com/ ', '', 'not a url'],
  slugRegex: /^[a-z0-9]+(?:-[a-z0-9]+)*$/i,
  reserveSlug: ['dashboard'],
})

describe('link search utilities', () => {
  it('checks the 48-byte escaped LIKE keyword limit', () => {
    expect(isWithinLinkSearchKeywordLimit('a'.repeat(48))).toBe(true)
    expect(isWithinLinkSearchKeywordLimit('a'.repeat(49))).toBe(false)
    expect(isWithinLinkSearchKeywordLimit('%'.repeat(24))).toBe(true)
    expect(isWithinLinkSearchKeywordLimit('%'.repeat(25))).toBe(false)
    expect(isWithinLinkSearchKeywordLimit('界'.repeat(16))).toBe(true)
    expect(isWithinLinkSearchKeywordLimit('界'.repeat(17))).toBe(false)
  })

  it('strips query strings from valid URLs and ignores invalid input', () => {
    expect(stripUrlQuery('https://target.example/launch?utm_source=xhs')).toBe('https://target.example/launch')
    expect(stripUrlQuery('  https://target.example/launch?a=1#section  ')).toBe('https://target.example/launch#section')
    expect(stripUrlQuery('not-a-url')).toBeUndefined()
    expect(stripUrlQuery('   ')).toBeUndefined()
  })

  it.each([
    ['https://example.com/spring-sale-newsletter-signup-form', 'spring-sale-newsletter-signup-form'],
    ['https://EXAMPLE.COM/foo/?utm_source=xhs#top', 'foo'],
    ['http://example.com/foo', 'foo'],
    ['  https://go.example.com/promo-2026  ', 'promo-2026'],
    ['http://localhost:7465/local-slug', 'local-slug'],
    ['go.example.com/no-scheme-slug?ref=1', 'no-scheme-slug'],
    ['localhost:7465/no-scheme-port', 'no-scheme-port'],
    ['go.example.com/foo?next=https://other.example/bar', 'foo'],
    ['https://example.com/MiXeD', 'MiXeD'],
  ])('resolves the own short link %s to its slug', (query, slug) => {
    expect(resolve(query)).toEqual({ slug })
  })

  it.each([
    'https://other.example/foo',
    'other.example/foo',
    'https://example.com.evil.test/foo',
    'https://example.com:8443/foo',
    'https://example.com/',
    'example.com',
    'https://example.com/Dashboard',
    'https://example.com/a/b',
    'https://user:pass@example.com/foo',
    'ftp://example.com/foo',
  ])('keeps %s a keyword search', (query) => {
    expect(resolve(query)).toEqual({ q: query })
  })

  it('takes slugs with slashes when the slug pattern allows them', () => {
    const nested = createLinkSearchResolver({
      origins: ['https://example.com'],
      slugRegex: /^[a-z0-9]+(?:[-/][a-z0-9]+)*$/i,
      reserveSlug: [],
    })
    expect(nested('https://example.com/a/b/')).toEqual({ slug: 'a/b' })
  })

  it('resolves long slugs, long external URLs, and normal keywords', () => {
    expect(resolve('   ')).toBeUndefined()
    expect(resolve('spring-sale-newsletter-signup-form')).toEqual({ q: 'spring-sale-newsletter-signup-form' })

    const longSlug = 'spring-sale-newsletter-signup-form-with-extra-segments'
    expect(resolve(longSlug)).toEqual({ slug: longSlug })

    const longExternalUrl = 'https://docs.example.org/guides/very-long-destination-url?utm_source=sink'
    expect(resolve(longExternalUrl)).toEqual({ url: longExternalUrl })

    const oversizedPhrase = 'this is a long free-form search phrase exceeding forty eight bytes'
    expect(resolve(oversizedPhrase)).toEqual({ q: oversizedPhrase })
  })

  it('matches local search items consistently across slug, url, and keyword selectors', () => {
    const item = {
      slug: 'spring-sale',
      url: 'https://target.example/launch',
      comment: 'Newsletter promo',
      tags: ['campaign'],
    }

    expect(matchesLinkSearchSelector(item, { slug: 'spring-sale' })).toBe(true)
    expect(matchesLinkSearchSelector(item, { slug: 'Spring-Sale' })).toBe(true)
    expect(matchesLinkSearchSelector(item, { slug: 'spring' })).toBe(false)
    expect(matchesLinkSearchSelector({ ...item, slug: 'Spring-Sale' }, { slug: 'spring-sale' })).toBe(false)
    expect(matchesLinkSearchSelector(item, { url: 'https://target.example/launch?utm_source=x' })).toBe(true)
    expect(matchesLinkSearchSelector(item, { url: 'https://target.example/other' })).toBe(false)
    expect(matchesLinkSearchSelector(item, { q: 'PROMO' })).toBe(true)
    expect(matchesLinkSearchSelector(item, { q: 'campaign' })).toBe(true)
    expect(matchesLinkSearchSelector(item, undefined)).toBe(false)
  })
})
