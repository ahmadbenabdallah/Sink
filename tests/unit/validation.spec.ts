import type { H3Error } from 'h3'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { getImportIssueKind, makeZodValidator } from '../../app/utils/validation'
import { parseValidated } from '../../server/utils/validation'

describe('makeZodValidator', () => {
  const validate = makeZodValidator(z.string().trim().max(5), () => 'Too long, translated')

  it('accepts a valid value', () => {
    expect(validate({ value: ' abcde ' })).toBeUndefined()
  })

  it('returns the caller message, never the zod text', () => {
    expect(validate({ value: 'abcdef' })).toBe('Too long, translated')
    expect(makeZodValidator(z.string().regex(/^[a-z]+$/), () => 'Invalid, translated')({ value: 'A1' }))
      .toBe('Invalid, translated')
  })
})

describe('getImportIssueKind', () => {
  const schema = z.object({
    links: z.array(z.object({
      url: z.string().min(1).max(30).url(),
      slug: z.string().max(10).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/i).refine(slug => slug !== 'dashboard', 'slug is reserved'),
      comment: z.string().max(5).optional(),
      createdAt: z.number().int().optional(),
    })).min(1),
  })

  function kinds(link: Record<string, unknown>) {
    const result = schema.safeParse({ links: [{ url: 'https://example.com', slug: 'ok', ...link }] })
    return result.success ? [] : result.error.issues.map(getImportIssueKind)
  }

  it('maps slug problems', () => {
    expect(kinds({ slug: 'my_link' })).toEqual(['slug_invalid'])
    expect(kinds({ slug: 'dashboard' })).toEqual(['slug_reserved'])
    expect(kinds({ slug: 'a'.repeat(11) })).toEqual(['too_long'])
  })

  it('maps URL problems', () => {
    expect(kinds({ url: 'not a url' })).toEqual(['url_invalid'])
    expect(kinds({ url: undefined })).toEqual(['required'])
  })

  it('maps length and type problems', () => {
    expect(kinds({ comment: 'too long' })).toEqual(['too_long'])
    expect(kinds({ createdAt: 'yesterday' })).toEqual(['invalid'])
    expect(schema.safeParse({ links: [] }).error?.issues.map(getImportIssueKind)).toEqual(['required'])
  })
})

describe('parseValidated', () => {
  interface ValidationErrorData {
    message: string
    issues: { code: string, path: string, message: string }[]
  }

  function validationError(schema: z.ZodType, input: unknown): H3Error<ValidationErrorData> {
    try {
      parseValidated(schema, input)
    }
    catch (error) {
      return error as H3Error<ValidationErrorData>
    }
    throw new Error('Expected parseValidated to throw')
  }

  it('returns the parsed value', () => {
    expect(parseValidated(z.object({ name: z.string().trim() }), { name: ' a ' })).toEqual({ name: 'a' })
  })

  it('shortens long paths and messages and caps the reported issues', () => {
    const longKey = 'k'.repeat(200)
    const schema = z.object({
      [longKey]: z.string().min(1, 'm'.repeat(400)),
      a: z.number(),
      b: z.number(),
      c: z.number(),
      d: z.number(),
      e: z.number(),
    })

    const error = validationError(schema, { [longKey]: '' })

    expect(error.statusCode).toBe(400)
    expect(error.statusMessage).toBe('Validation Error')
    expect(error.data?.issues).toHaveLength(5)
    expect(error.data?.issues[0]?.path).toHaveLength(128)
    expect(error.data?.issues[0]?.message).toHaveLength(256)
    expect(error.data?.message).toContain('(and 1 more)')
  })

  it('leaves nested union errors out', () => {
    const item = z.object({ url: z.string().url(), slug: z.string().min(1) })
    const schema = z.union([z.array(item), z.object({ links: z.array(item) })])

    const error = validationError(schema, Array.from({ length: 100 }, () => ({ url: 'bad' })))

    expect(error.data?.issues).toEqual([{ code: 'invalid_union', path: '', message: expect.any(String) }])
    expect(JSON.stringify(error.data).length).toBeLessThan(512)
  })
})
