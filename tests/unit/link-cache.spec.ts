import type { H3Event } from 'h3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { deleteLinkCache } from '../../server/services/link-store/kv'

vi.mock('#shared/schemas/link', () => ({ parseLegacyKvLink: vi.fn() }))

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
    kvDelete.mockRejectedValueOnce(new Error('KV DELETE failed: 429 Too Many Requests')).mockResolvedValueOnce(undefined)

    const done = deleteLinkCache(event, 'gone')
    await vi.advanceTimersByTimeAsync(999)
    expect(kvDelete).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(1)
    await done

    expect(kvDelete.mock.calls).toEqual([['link:gone'], ['link:gone']])
    expect(consoleError).not.toHaveBeenCalled()
  })

  it('logs and resolves when the second try fails too', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    kvDelete.mockRejectedValue(new Error('KV is down'))

    const done = deleteLinkCache(event, 'gone')
    await vi.advanceTimersByTimeAsync(1000)
    await expect(done).resolves.toBeUndefined()

    expect(kvDelete).toHaveBeenCalledTimes(2)
    expect(consoleError).toHaveBeenCalledWith(expect.objectContaining({ operation: 'delete', slug: 'gone' }))
  })
})
