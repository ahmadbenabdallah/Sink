import { createPinia, defineStore, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'
import { useDashboardLinksSearchStore } from '../../app/composables/useDashboardLinksSearchStore'

const { useAPIMock } = vi.hoisted(() => ({
  useAPIMock: vi.fn(async () => []),
}))

vi.mock('#imports', () => ({ defineStore, useNuxtApp: () => ({ $i18n: { t: (key: string) => key } }) }))
vi.mock('@/utils/api', () => ({ useAPI: useAPIMock }))
vi.mock('#shared/utils/link-search', async () => import('../../shared/utils/link-search'))
vi.mock('@/utils/http-error', async () => import('../../app/utils/http-error'))

describe('dashboard links search store', () => {
  const linksStore = reactive({
    status: 'active',
    tag: undefined as string | undefined,
  })

  beforeEach(() => {
    setActivePinia(createPinia())
    linksStore.tag = undefined
    useAPIMock.mockClear()
    vi.stubGlobal('useDashboardLinksStore', () => linksStore)
    vi.stubGlobal('useRequestURL', () => new URL('https://example.com/dashboard/links'))
    vi.stubGlobal('useRuntimeConfig', () => ({ public: { siteUrl: 'https://go.example.com' } }))
    vi.stubGlobal('useAppConfig', () => ({
      slugRegex: /^[a-z0-9]+(?:-[a-z0-9]+)*$/i,
      reserveSlug: ['dashboard'],
    }))
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('omits an unselected tag and includes a selected tag', async () => {
    const store = useDashboardLinksSearchStore()

    await store.searchLinks('needle')
    expect(useAPIMock).toHaveBeenLastCalledWith('/api/link/search', {
      query: {
        q: 'needle',
        limit: 20,
        status: 'active',
      },
    })

    linksStore.tag = 'product'
    await store.searchLinks('needle')
    expect(useAPIMock).toHaveBeenLastCalledWith('/api/link/search', {
      query: {
        q: 'needle',
        limit: 20,
        status: 'active',
        tag: 'product',
      },
    })
  })

  it('does not request an empty query', async () => {
    const store = useDashboardLinksSearchStore()

    await store.searchLinks('   ')

    expect(useAPIMock).not.toHaveBeenCalled()
    expect(store.requestStatus).toBe('idle')
  })

  it('checks exact URL duplicates in a request body', async () => {
    const store = useDashboardLinksSearchStore()

    await store.findDuplicateLink('https://example.com/path?ignored=1')

    expect(useAPIMock).toHaveBeenLastCalledWith('/api/link/search', {
      method: 'POST',
      body: {
        url: 'https://example.com/path',
        limit: 20,
      },
    })
  })

  it('distinguishes idle, loading, successful empty, and error states', async () => {
    const store = useDashboardLinksSearchStore()
    let resolveSearch: ((value: []) => void) | undefined
    useAPIMock.mockImplementationOnce(() => new Promise<[]>((resolve) => {
      resolveSearch = resolve
    }))

    const pendingSearch = store.searchLinks('needle')
    expect(store.requestStatus).toBe('loading')
    expect(store.loading).toBe(true)

    resolveSearch?.([])
    await pendingSearch
    expect(store.requestStatus).toBe('success')
    expect(store.loading).toBe(false)
    expect(store.links).toEqual([])

    // An ofetch error: transport text in `message`, the server's reason in `data`.
    useAPIMock.mockRejectedValueOnce(Object.assign(
      new Error('[GET] "/api/link/search": 423 Link migration is required'),
      { data: { statusMessage: 'Link migration is required' } },
    ))
    await store.searchLinks('other')
    expect(store.requestStatus).toBe('error')
    expect(store.error).toBe('Link migration is required')

    useAPIMock.mockRejectedValueOnce(new Error('[GET] "/api/link/search": 500 Server Error'))
    await store.searchLinks('another')
    expect(store.error).toBe('common.unexpected_error')

    store.invalidateSearch()
    expect(store.requestStatus).toBe('idle')
    expect(store.error).toBeNull()
  })

  it('resolves pasted own short links, long slugs and long URLs to exact queries', async () => {
    const store = useDashboardLinksSearchStore()
    const searched = async (query: string) => {
      await store.searchLinks(query)
      return useAPIMock.mock.lastCall as unknown
    }
    const filters = { limit: 20, status: 'active' }

    expect(await searched('https://example.com/spring-sale-newsletter-signup-form'))
      .toEqual(['/api/link/search', { query: { slug: 'spring-sale-newsletter-signup-form', ...filters } }])

    linksStore.tag = 'marketing'
    const taggedFilters = { ...filters, tag: 'marketing' }
    expect(await searched('https://go.example.com/promo?utm_source=xhs'))
      .toEqual(['/api/link/search', { query: { slug: 'promo', ...taggedFilters } }])

    const longSlug = 'spring-sale-newsletter-signup-form-with-extra-segments'
    expect(await searched(longSlug))
      .toEqual(['/api/link/search', { query: { slug: longSlug, ...taggedFilters } }])

    const longUrl = 'https://other.example/guides/a-very-long-destination-url?utm_source=sink'
    expect(await searched(longUrl))
      .toEqual(['/api/link/search', { query: { url: longUrl, ...taggedFilters } }])
  })

  it('keeps links synchronized after edits when searching by full short link', async () => {
    const store = useDashboardLinksSearchStore()
    useAPIMock.mockResolvedValueOnce([{ slug: 'promo', url: 'https://target.example/old', tags: [] }] as never)

    await store.searchLinks('https://go.example.com/promo')
    expect(store.links).toHaveLength(1)

    const edited = {
      id: 'id-1',
      slug: 'promo',
      url: 'https://target.example/new?ref=1',
      comment: 'Updated',
      tags: ['sale'],
      createdAt: 1,
      updatedAt: 2,
    }
    store.syncLink(edited, 'edit')
    store.syncLink({ ...edited, slug: 'promo-2' }, 'create')

    expect(store.links).toEqual([{
      slug: 'promo',
      url: 'https://target.example/new',
      comment: 'Updated',
      expiration: undefined,
      tags: ['sale'],
    }])
  })
})
