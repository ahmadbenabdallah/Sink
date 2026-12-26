import type { H3Event } from 'h3'
import { getHeader } from 'h3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { blobsMap, collectAccessLog, doublesMap, row2logs, writeAccessLog } from '../../server/utils/access-log'
import { countersWithHistory, historyPlan, metricsWithHistory, needsUnavailableFilter } from '../../server/utils/analytics-history'
import { buildCountersQuery, buildMetricsQuery, MetricsQuerySchema } from '../../server/utils/analytics-queries'
import { compileAnalyticsQuery } from '../../server/utils/analytics-sql'
import { FilterQuerySchema } from '../../shared/schemas/query'

vi.hoisted(() => {
  Object.assign(globalThis, {
    useRuntimeConfig: () => ({ dataset: 'sink', listQueryLimit: '500' }),
  })
})

vi.mock('#shared/utils/flag', () => ({ getFlag: vi.fn(() => '') }))
vi.mock('#shared/schemas/query', async () => import('../../shared/schemas/query'))

beforeEach(() => {
  // Nitro auto-imports these at build time.
  vi.stubGlobal('getHeader', getHeader)
  vi.stubGlobal('useRuntimeConfig', () => ({ dataset: 'sink', disableBotAccessLog: false }))
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

const event = {} as H3Event

function collect(query: string) {
  return collectAccessLog({
    path: `/event${query}`,
    node: { req: { headers: { 'user-agent': 'test', 'cf-connecting-ip': '203.0.113.7' } } },
    context: {
      cloudflare: { request: { cf: {} } },
      link: { id: 'event-id', slug: 'event', url: 'https://example.com/?utm_source=destination' },
    },
  } as unknown as H3Event)!
}

describe('incoming UTM labels', () => {
  it.each([
    ['', '', ''],
    ['?utm_medium=qr', '', ''],
    ['?utm_source&utm_campaign=', '', ''],
    ['?utm_source=wechat&utm_source=xhs&utm_campaign=Open+Day', 'wechat', 'Open Day'],
    ['?utm_campaign=+spring%0A+&utm_source=+posters%2Cprint+', 'posters,print', 'spring'],
    ['?utm_source=a%00b%1Fc%7Fd%C2%85e', 'abcde', ''],
    [`?utm_source=${'x'.repeat(129)}&utm_campaign=${encodeURIComponent('春'.repeat(129))}`, 'x'.repeat(128), '春'.repeat(128)],
    // The escape Analytics Engine accepts for these two is not documented, so they are never stored.
    ['?utm_source=%27%5Cit%27s%5C&utm_campaign=x%5C%27%20or%201%3D1', 'its', 'x or 1=1'],
  ])('records only the labels on the short link for %s', (query, source, campaign) => {
    const { logs, click } = collect(query)

    expect(logs).toMatchObject({ utm_source: source, utm_campaign: campaign })
    expect(click).not.toHaveProperty('utm_source')
    expect(click).not.toHaveProperty('utm_campaign')
  })

  it('stays well formed when the cut splits a surrogate pair', () => {
    const { utm_source: source } = collect(`?utm_source=${'x'.repeat(127)}${encodeURIComponent('😀')}`).logs

    expect(source).toBe(`${'x'.repeat(127)}\uFFFD`)
  })

  it('stores nothing the filter would refuse', () => {
    const { logs } = collect(`?utm_source=${encodeURIComponent(`' \\\n ${'x '.repeat(127)}😀`)}&utm_campaign=%FF`)

    expect(FilterQuerySchema.safeParse({ utm_source: logs.utm_source, utm_campaign: logs.utm_campaign }).success).toBe(true)
  })
})

describe('access log layout', () => {
  // Pinned on purpose: Analytics Engine keeps three months of rows written with
  // these positions, so an existing one must never move. blob17 is left for upstream's `domain`.
  it('keeps every earlier column and puts the UTM labels at blob18 and blob19', () => {
    expect(blobsMap).toEqual({
      blob1: 'slug',
      blob2: 'url',
      blob3: 'ua',
      blob4: 'ip',
      blob5: 'referer',
      blob6: 'country',
      blob7: 'region',
      blob8: 'city',
      blob9: 'timezone',
      blob10: 'language',
      blob11: 'os',
      blob12: 'browser',
      blob13: 'browserType',
      blob14: 'device',
      blob15: 'deviceType',
      blob16: 'COLO',
      blob18: 'utm_source',
      blob19: 'utm_campaign',
    })
    expect(doublesMap).toEqual({ double1: 'latitude', double2: 'longitude' })
  })

  it('writes the unused blob17 as an empty string, so the labels land in their columns', () => {
    vi.stubEnv('NODE_ENV', 'production')
    const writeDataPoint = vi.fn()
    const names = ['slug', 'url', 'ua', 'ip', 'referer', 'country', 'region', 'city', 'timezone', 'language', 'os', 'browser', 'browserType', 'device', 'deviceType', 'COLO']

    writeAccessLog(
      { context: { cloudflare: { env: { ANALYTICS: { writeDataPoint } } }, link: { id: 'link-id' } } } as unknown as H3Event,
      { ...Object.fromEntries(names.map(name => [name, `<${name}>`])), utm_source: 'wechat', utm_campaign: 'spring', latitude: 1.5, longitude: -0.12 } as unknown as Parameters<typeof writeAccessLog>[1],
    )

    expect(writeDataPoint).toHaveBeenCalledWith({
      indexes: ['link-id'],
      blobs: [...names.map(name => `<${name}>`), '', 'wechat', 'spring'],
      doubles: [1.5, -0.12],
    })
  })

  it('reads a row by column name, and a visit recorded before UTM tracking as untagged', () => {
    expect(row2logs({ blob1: 'event', blob16: 'CDG', blob18: 'wechat', blob19: 'spring', double1: '1.5' }))
      .toMatchObject({ slug: 'event', COLO: 'CDG', utm_source: 'wechat', utm_campaign: 'spring', latitude: 1.5, longitude: 0 })
    expect(row2logs({ blob1: 'event', blob16: 'CDG' })).toMatchObject({ slug: 'event', COLO: 'CDG', utm_source: '', utm_campaign: '' })
  })
})

describe('metric lists and filters by UTM label', () => {
  it.each([['utm_source', 'blob18'], ['utm_campaign', 'blob19']] as const)('groups by %s, matching a label whole and an empty one as untagged', (type, column) => {
    const filters = { utm_source: 'posters,print', utm_campaign: '' }
    const metrics = compileAnalyticsQuery(buildMetricsQuery({ type, ...filters, limit: 10 }, event))

    expect(metrics).toContain(`select ${column} as name`)
    for (const compiled of [metrics, compileAnalyticsQuery(buildCountersQuery(filters, event))])
      expect(compiled).toContain('where blob18 in (\'posters,print\') and blob19 in (\'\')')
  })

  it('adds no condition without a UTM filter, and still ignores the other filters when empty', () => {
    expect(compileAnalyticsQuery(buildCountersQuery({ country: '', slug: '' }, event))).not.toContain('where')
  })

  it.each(['bad\nsource', 'x'.repeat(129), '\'', '\\', 'x\\\' or 1=1 --'])('refuses a value that is never stored: %j', (value) => {
    expect(FilterQuerySchema.safeParse({ utm_source: value }).success).toBe(false)
    expect(FilterQuerySchema.safeParse({ utm_campaign: value }).success).toBe(false)
  })

  it('accepts both as metric types', () => {
    expect(MetricsQuerySchema.safeParse({ type: 'utm_source' }).success).toBe(true)
    expect(MetricsQuerySchema.safeParse({ type: 'utm_campaign' }).success).toBe(true)
  })
})

// The daily rollups hold no UTM labels, so days read from D1 must never be counted under one.
describe('days older than Analytics Engine keeps, under UTM', () => {
  const NOW = Date.UTC(2027, 2, 1, 10)
  const range = { startAt: Date.UTC(2026, 11, 1) / 1000, endAt: NOW / 1000 }
  const withoutD1 = { context: { cloudflare: { env: {} } } } as unknown as H3Event
  const history = { daysFromRollups: 0, missingDays: 2, unavailable: 'filter' }

  it('counts an empty label as a filter the daily rows cannot apply', () => {
    expect(needsUnavailableFilter({ utm_source: 'wechat' })).toBe(true)
    expect(needsUnavailableFilter({ utm_source: '' })).toBe(true)
    expect(needsUnavailableFilter({ utm_campaign: '' })).toBe(true)
    expect(needsUnavailableFilter({ utm_source: undefined })).toBe(false)
  })

  it.each(['wechat', ''])('leaves the old days out of the counters under utm_source=%j, and says so', async (source) => {
    const query = { ...range, utm_source: source }
    const readRecent = vi.fn(async () => ({ data: [{ visits: 1, visitors: 1, referers: 0 }] }))

    const answer = await countersWithHistory(withoutD1, historyPlan(query, NOW)!, query, readRecent)

    expect(readRecent).toHaveBeenCalledWith(range)
    expect(answer).toEqual({ data: [{ visits: 1, visitors: 1, referers: 0 }], history })
  })

  it.each(['utm_source', 'utm_campaign'])('leaves the old days out of the %s list, and says so', async (type) => {
    const query = { ...range, type, limit: 10 }
    const readRecent = vi.fn(async () => ({ data: [{ name: 'wechat', count: 1 }] }))

    const answer = await metricsWithHistory(withoutD1, historyPlan(query, NOW)!, query, readRecent)

    expect(readRecent).toHaveBeenCalledWith(range)
    expect(answer).toEqual({ data: [{ name: 'wechat', count: 1 }], history })
  })
})
