import type { H3Event } from 'h3'
import type { Link } from '../../shared/schemas/link'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createLink, createLinks, deleteLink, getLink, updateLink } from '../../server/utils/link-store'

const mocks = vi.hoisted(() => ({
  d1CreateLink: vi.fn(),
  d1CreateLinks: vi.fn(),
  d1DeleteLink: vi.fn(),
  d1GetActiveLink: vi.fn(),
  d1GetActiveLinkVersions: vi.fn(),
  d1UpdateLink: vi.fn(),
  deleteLinkCache: vi.fn(),
  putLinkCache: vi.fn(),
  readCompletedLinkMigrationMarker: vi.fn(),
  readLegacyKvLink: vi.fn(),
}))

vi.mock('#shared/utils/link-password', async () => import('../../shared/utils/link-password'))

vi.mock('../../server/services/link-store/d1', () => ({
  d1CountLinks: vi.fn(),
  d1CreateLink: mocks.d1CreateLink,
  d1CreateLinks: mocks.d1CreateLinks,
  d1DeleteLink: mocks.d1DeleteLink,
  d1GetActiveLink: mocks.d1GetActiveLink,
  d1GetActiveLinkVersions: mocks.d1GetActiveLinkVersions,
  d1GetAnyLink: vi.fn(),
  d1GetLinkWithMetadata: vi.fn(),
  d1HasActiveLinkVersion: vi.fn(),
  d1IterateAllLinks: vi.fn(),
  d1ListLinks: vi.fn(),
  d1ListTags: vi.fn(),
  d1SearchLinks: vi.fn(),
  d1UpdateLink: mocks.d1UpdateLink,
}))

vi.mock('../../server/services/link-store/kv', () => ({
  deleteLinkCache: mocks.deleteLinkCache,
  isActiveLinkExpiration: () => true,
  putLinkCache: mocks.putLinkCache,
  readLegacyKvLink: mocks.readLegacyKvLink,
}))

vi.mock('../../server/services/link-store/migration', () => ({
  insertMigratedKvLink: vi.fn(),
  readCompletedLinkMigrationMarker: mocks.readCompletedLinkMigrationMarker,
}))

describe('deleteLink', () => {
  afterEach(() => {
    vi.clearAllMocks()
  })

  it.each([true, false])('reports %s from the store and clears the cache either way', async (removed) => {
    mocks.d1DeleteLink.mockResolvedValue(removed)

    await expect(deleteLink({} as H3Event, 'gone')).resolves.toBe(removed)

    expect(mocks.deleteLinkCache).toHaveBeenCalledWith(expect.anything(), 'gone')
  })
})

describe('when the cache write fails', () => {
  const event = { context: { cloudflare: { env: {} } } } as unknown as H3Event
  const link: Link = { id: 'id', slug: 'cached', url: 'https://example.com/new', createdAt: 1, updatedAt: 2, tags: [] }

  beforeEach(() => {
    mocks.putLinkCache.mockResolvedValue(false)
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  it('drops the old entry after an update and still reports success', async () => {
    mocks.d1UpdateLink.mockResolvedValue({ updated: true, effectiveExpiresAt: null })

    await expect(updateLink(event, link)).resolves.toBe(true)

    expect(mocks.deleteLinkCache).toHaveBeenCalledWith(event, link.slug)
  })

  it('drops an entry left by an earlier link after a create and still reports success', async () => {
    mocks.d1CreateLink.mockResolvedValue({ created: true, effectiveExpiresAt: null })

    await expect(createLink(event, link)).resolves.toBe(true)

    expect(mocks.deleteLinkCache).toHaveBeenCalledWith(event, link.slug)
  })

  it('spends no delete on a redirect, which only writes when no entry was usable', async () => {
    mocks.readLegacyKvLink.mockResolvedValue({ link: null, metadata: null })
    mocks.readCompletedLinkMigrationMarker.mockResolvedValue({ version: 1 })
    mocks.d1GetActiveLink.mockResolvedValue({ link, effectiveExpiresAt: null })

    await expect(getLink(event, link.slug)).resolves.toEqual(link)

    expect(mocks.putLinkCache).toHaveBeenCalledOnce()
    expect(mocks.deleteLinkCache).not.toHaveBeenCalled()
  })
})

describe('createLinks', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.clearAllMocks()
  })

  it('keeps D1 success when post-write cache verification fails', async () => {
    const link: Link = {
      id: 'bulk-id',
      slug: 'bulk-success',
      url: 'https://example.com',
      createdAt: 1,
      updatedAt: 1,
      tags: [],
    }
    mocks.d1CreateLinks.mockResolvedValue([{ created: true, effectiveExpiresAt: null }])
    mocks.putLinkCache.mockResolvedValue(true)
    mocks.d1GetActiveLinkVersions.mockRejectedValue(new Error('version query failed'))
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})

    await expect(createLinks({} as H3Event, [link])).resolves.toEqual([{ created: true }])

    expect(mocks.d1CreateLinks).toHaveBeenCalledOnce()
    expect(mocks.deleteLinkCache).toHaveBeenCalledWith(expect.anything(), link.slug)
    expect(consoleError).toHaveBeenCalledWith(expect.objectContaining({ operation: 'bulk-write-through' }))
  })
})
