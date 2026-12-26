import { createPinia, defineStore, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { useDashboardAnalysisStore } from '../../app/composables/analysis'

vi.mock('#imports', () => ({ defineStore, useI18n: () => ({ locale: ref('en-US') }) }))
vi.mock('@/utils/dashboard-query', async () => import('../../app/utils/dashboard-query'))
vi.mock('@/utils/time', () => ({ computeDateRange: () => [1, 2] }))

const route = { datePreset: 'last-7d', slugs: [], view: 'trend', metric: 'visits' } as const

describe('dashboard analysis store filters', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('combines the slug and UTM filters, and keeps an empty label as a filter', () => {
    const store = useDashboardAnalysisStore()

    store.updateFilter('utm_source', 'posters,print')
    store.updateFilter('utm_campaign', '')
    store.updateFilter('slug', 'b, a')
    expect(store.filters).toEqual({ slug: 'b,a', utm_source: 'posters,print', utm_campaign: '' })

    store.updateFilter('slug', '')
    expect(store.filters).toEqual({ utm_source: 'posters,print', utm_campaign: '' })
  })

  it('ignores a filter type the page does not offer', () => {
    const store = useDashboardAnalysisStore()
    store.updateFilter('country', 'FR')
    expect(store.filters).toEqual({})
  })

  it('clears one UTM filter and leaves the others', () => {
    const store = useDashboardAnalysisStore()
    store.updateFilter('slug', 'a')
    store.updateFilter('utm_source', 'wechat')
    store.updateFilter('utm_campaign', 'spring')

    store.clearUtmFilter('utm_source')

    expect(store.filters).toEqual({ slug: 'a', utm_campaign: 'spring' })
    expect(store.filters).not.toHaveProperty('utm_source')
  })

  it('takes the filters from the URL and drops the ones it no longer has', () => {
    const store = useDashboardAnalysisStore()

    store.applyRouteState({ ...route, slugs: ['a'], utm_source: '' })
    expect(store.filters).toEqual({ slug: 'a', utm_source: '' })

    store.applyRouteState({ ...route, slugs: [] })
    expect(Object.keys(store.filters)).toEqual([])
  })
})
