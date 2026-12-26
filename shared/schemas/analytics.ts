import { z } from 'zod'

export const UTM_FIELDS = ['utm_source', 'utm_campaign'] as const
export type UtmField = typeof UTM_FIELDS[number]
export const UTM_MAX_LENGTH = 128

/** A UTM label as stored: no control character, and no `'` or `\`, whose escape in Analytics Engine SQL is not documented. */
export const UtmValueSchema = z.string().max(UTM_MAX_LENGTH).regex(/^[^\p{Cc}'\\]*$/u)

export function isUtmField(field: string): field is UtmField {
  return (UTM_FIELDS as readonly string[]).includes(field)
}
