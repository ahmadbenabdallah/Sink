import { describe, expect, it } from 'vitest'
import {
  isSameDashboardQuery,
  isTrafficSort,
  parseAnalysisQuery,
  parseLinksQuery,
  parseRealtimeQuery,
  serializeAnalysisQuery,
  serializeLinksQuery,
  serializeRealtimeQuery,
} from '../../app/utils/dashboard-query'

describe('analysis dashboard query', () => {
  it('omits default values when serializing', () => {
    expect(serializeAnalysisQuery({
      datePreset: 'last-7d',
      slugs: [],
      view: 'trend',
      metric: 'visits',
    })).toEqual({})
  })

  it('gives a valid custom range precedence over a preset', () => {
    expect(parseAnalysisQuery({ range: 'today', from: '100', to: '200' })).toEqual({
      datePreset: null,
      dateRange: [100, 200],
      slugs: [],
      view: 'trend',
      metric: 'visits',
    })
    expect(serializeAnalysisQuery({
      datePreset: null,
      dateRange: [100, 200],
      slugs: [],
      view: 'trend',
      metric: 'visits',
    })).toEqual({ from: '100', to: '200' })
  })

  it('serializes a preset without a stale custom range', () => {
    expect(serializeAnalysisQuery({
      datePreset: 'today',
      dateRange: [100, 200],
      slugs: [],
      view: 'trend',
      metric: 'visits',
    })).toEqual({ range: 'today' })
  })

  it('supports modern range, slugs, view, and metric fields', () => {
    expect(parseAnalysisQuery({
      range: 'last-30d',
      slugs: 'beta, alpha',
      view: 'heatmap',
      metric: 'visitors',
    })).toEqual({
      datePreset: 'last-30d',
      dateRange: undefined,
      slugs: ['alpha', 'beta'],
      view: 'heatmap',
      metric: 'visitors',
    })
    expect(serializeAnalysisQuery({
      datePreset: 'last-30d',
      slugs: ['beta', 'alpha'],
      view: 'heatmap',
      metric: 'visitors',
    })).toEqual({
      range: 'last-30d',
      slugs: ['alpha', 'beta'],
      view: 'heatmap',
      metric: 'visitors',
    })
  })

  it('ignores legacy preset, time, and filters fields', () => {
    expect(parseAnalysisQuery({
      preset: 'today',
      time: JSON.stringify({ startAt: 10, endAt: 20 }),
      filters: JSON.stringify({ slug: 'beta, alpha' }),
    })).toEqual({
      datePreset: 'last-7d',
      dateRange: undefined,
      slugs: [],
      view: 'trend',
      metric: 'visits',
    })
  })

  it('normalizes invalid modern enums, times, and slugs to defaults', () => {
    expect(parseAnalysisQuery({
      range: 'tomorrow',
      from: '-1',
      to: 'not-a-time',
      slugs: 'valid, not valid, /bad',
      view: 'table',
      metric: 'clicks',
    })).toEqual({
      datePreset: 'last-7d',
      dateRange: undefined,
      slugs: ['valid'],
      view: 'trend',
      metric: 'visits',
    })
  })

  it('deduplicates and sorts slugs and preserves array query serialization', () => {
    const state = parseAnalysisQuery({ slugs: ['zeta,alpha', 'beta', 'alpha', null] })
    expect(state.slugs).toEqual(['alpha', 'beta', 'zeta'])
    expect(serializeAnalysisQuery(state)).toEqual({
      slugs: ['alpha', 'beta', 'zeta'],
    })
  })

  it('disallows slugs for detail query state and serialization', () => {
    const state = parseAnalysisQuery({
      slugs: ['beta', 'alpha'],
    }, false)
    expect(state.slugs).toEqual([])

    state.slugs = ['alpha']
    expect(serializeAnalysisQuery(state, { slug: 'detail', allowSlugs: false })).toEqual({ slug: 'detail' })
  })

  it.each(['xhs', 'posters,print', '', '小红书', ' News Letter '])('preserves exact UTM labels across overview and detail URLs: %j', (source) => {
    for (const allowSlugs of [true, false]) {
      const query = serializeAnalysisQuery(parseAnalysisQuery({ utm_source: source, utm_campaign: 'Open Day' }, allowSlugs), { allowSlugs })
      expect(query).toEqual({ utm_source: source, utm_campaign: 'Open Day' })
      expect(parseAnalysisQuery(query, allowSlugs)).toMatchObject({ utm_source: source, utm_campaign: 'Open Day' })
    }
  })

  it.each(['x'.repeat(129), 'bad\nsource', 'it\'s', null])('ignores a UTM source that is never stored: %j', (source) => {
    expect(parseAnalysisQuery({ utm_source: source })).not.toHaveProperty('utm_source')
  })

  it('uses the first of repeated UTM labels', () => {
    expect(parseAnalysisQuery({ utm_source: ['first', 'second'] }).utm_source).toBe('first')
  })
})

describe('realtime dashboard query', () => {
  it('supports modern window and slugs and serializes only non-default values', () => {
    expect(parseRealtimeQuery({ window: 'last-10m', slugs: 'zeta, alpha' })).toEqual({
      window: 'last-10m',
      slugs: ['alpha', 'zeta'],
    })
    expect(serializeRealtimeQuery({ window: 'last-1h', slugs: [] })).toEqual({})
    expect(serializeRealtimeQuery({ window: 'last-10m', slugs: ['zeta', 'alpha', 'zeta'] })).toEqual({
      window: 'last-10m',
      slugs: ['alpha', 'zeta'],
    })
  })

  it('ignores legacy time and filters fields', () => {
    expect(parseRealtimeQuery({
      time: 'last-10m',
      filters: JSON.stringify({ slug: 'beta, alpha' }),
    })).toEqual({ window: 'last-1h', slugs: [] })
  })

  it('normalizes invalid modern windows and slugs', () => {
    expect(parseRealtimeQuery({
      window: 'forever',
      slugs: ['valid', 'not valid', '/bad'],
    })).toEqual({ window: 'last-1h', slugs: ['valid'] })
  })
})

describe('links dashboard query', () => {
  it('reads and writes the traffic sorts, and still falls back to newest', () => {
    for (const sort of ['visits', 'visitors', 'referers'] as const) {
      expect(parseLinksQuery({ sort }).sort).toBe(sort)
      expect(serializeLinksQuery({ status: 'active', sort })).toEqual({ sort })
    }
    expect(parseLinksQuery({ sort: 'clicks' }).sort).toBe('newest')
  })

  it('tells the traffic sorts apart from the date and name sorts', () => {
    expect(['visits', 'visitors', 'referers'].every(sort => isTrafficSort(sort))).toBe(true)
    expect(['newest', 'oldest', 'az', 'za'].some(sort => isTrafficSort(sort))).toBe(false)
  })

  it('normalizes invalid values and omits defaults', () => {
    expect(parseLinksQuery({ status: 'disabled', sort: 'popular', tag: '   ' })).toEqual({
      status: 'active',
      sort: 'newest',
      tag: undefined,
    })
    expect(serializeLinksQuery({ status: 'active', sort: 'newest' })).toEqual({})
  })

  it('normalizes and serializes non-default values', () => {
    const state = parseLinksQuery({ status: 'expired', sort: 'az', tag: '  Product  ' })
    expect(state).toEqual({ status: 'expired', sort: 'az', tag: 'product' })
    expect(serializeLinksQuery(state)).toEqual({ status: 'expired', sort: 'az', tag: 'product' })
  })
})

describe('dashboard query comparison', () => {
  it('ignores key order and value order', () => {
    expect(isSameDashboardQuery(
      { view: 'heatmap', slugs: ['zeta', 'alpha'] },
      { slugs: ['alpha', 'zeta'], view: 'heatmap' },
    )).toBe(true)
  })

  it('still detects different query values', () => {
    expect(isSameDashboardQuery({ slugs: ['alpha'] }, { slugs: ['beta'] })).toBe(false)
  })

  it('detects valueless and partially valueless query fields', () => {
    expect(isSameDashboardQuery({ unknown: null }, {})).toBe(false)
    expect(isSameDashboardQuery({ slugs: ['alpha', null] }, { slugs: ['alpha'] })).toBe(false)
  })
})
