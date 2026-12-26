import type { H3Event } from 'h3'
import type { Link } from '../../shared/schemas/link'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { deleteLinkCache, putLinkCache } from '../../server/services/link-store/kv'

vi.mock('#shared/schemas/link', () => ({ parseLegacyKvLink: vi.fn() }))

describe('putLinkCache', () => {
  const NOW = 1_800_000_000
  const DAY = 86_400
  const kvPut = vi.fn()
  const event = { context: { cloudflare: { env: { KV: { put: kvPut } } } } } as unknown as H3Event
  const link: Link = { id: 'id', slug: 'cached', url: 'https://example.com', createdAt: 1, updatedAt: 1, tags: [] }

  beforeEach(() => {
    vi.useFakeTimers({ now: NOW * 1000 })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    kvPut.mockReset()
  })

  it.each([
    ['no expiration', null, NOW + DAY],
    ['a later expiration', NOW + 2 * DAY, NOW + DAY],
    ['an earlier expiration', NOW + 61, NOW + 61],
  ])('keeps an entry for a day at most: %s', async (_, expiration, keyExpiration) => {
    const stored = expiration === null ? link : { ...link, expiration }

    await expect(putLinkCache(event, stored, expiration)).resolves.toBe(true)

    // The cap is on the key only; the stored link keeps its own expiration, or none.
    expect(kvPut).toHaveBeenCalledWith('link:cached', JSON.stringify(stored), { expiration: keyExpiration })
  })

  it.each([NOW + 60, NOW - 1])('does not send a write KV would reject or that expires as it arrives (expiration %i)', async (expiration) => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})

    await expect(putLinkCache(event, { ...link, expiration }, expiration)).resolves.toBe(false)

    expect(kvPut).not.toHaveBeenCalled()
    expect(consoleError).not.toHaveBeenCalled()
  })
})

describe('deleteLinkCache', () => {
  const kvDelete = vi.fn()
  const event = { context: { cloudflare: { env: { KV: { delete: kvDelete } } } } } as unknown as H3Event

  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    kvDelete.mockReset()
  })

  it('tries a failed delete once more, a second later', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    kvDelete.mockRejectedValueOnce(new Error('KV DELETE failed: 429 Too Many Requests')).mockResolvedValueOnce(undefined)

    const done = deleteLinkCache(event, 'gone')
    await vi.advanceTimersByTimeAsync(999)
    expect(kvDelete).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(1)
    await done

    expect(kvDelete.mock.calls).toEqual([['link:gone'], ['link:gone']])
    expect(consoleError).not.toHaveBeenCalled()
    expect(consoleWarn).toHaveBeenCalledWith(expect.objectContaining({ slug: 'gone', error: 'KV DELETE failed: 429 Too Many Requests' }))
  })

  it('logs and resolves when the second try fails too', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    kvDelete.mockRejectedValue(new Error('KV is down'))

    const done = deleteLinkCache(event, 'gone')
    await vi.advanceTimersByTimeAsync(1000)
    await expect(done).resolves.toBeUndefined()

    expect(kvDelete).toHaveBeenCalledTimes(2)
    expect(consoleError).toHaveBeenCalledWith(expect.objectContaining({ operation: 'delete', slug: 'gone' }))
  })
})
