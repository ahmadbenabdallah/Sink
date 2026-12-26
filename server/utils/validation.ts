import type { H3Event } from 'h3'
import type { z } from 'zod'
import { createError, readBody } from 'h3'

const MAX_ISSUES = 5
const MAX_PATH_LENGTH = 128
const MAX_MESSAGE_LENGTH = 256

function truncate(value: string, maxLength: number): string {
  return value.length <= maxLength ? value : `${value.slice(0, maxLength - 1)}…`
}

/** Reads only the first top-level issues: `error.message` serializes every one, so a small body could force a huge 400. */
function formatValidationError(error: z.ZodError) {
  const issues = error.issues.slice(0, MAX_ISSUES).map(issue => ({
    code: issue.code,
    path: truncate(issue.path.map(String).join('.'), MAX_PATH_LENGTH),
    message: truncate(issue.message, MAX_MESSAGE_LENGTH),
  }))
  const summary = issues.map(({ path, message }) => path ? `${path}: ${message}` : message).join('; ')
  const remaining = error.issues.length - issues.length

  return { message: remaining > 0 ? `${summary} (and ${remaining} more)` : summary, issues }
}

/** Parses `input`, or throws a 400 whose size does not depend on the input. */
export function parseValidated<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const result = schema.safeParse(input)
  if (result.success)
    return result.data

  const data = formatValidationError(result.error)
  throw createError({ status: 400, statusText: 'Validation Error', message: data.message, data })
}

/** Use instead of h3's `readValidatedBody`, which returns the whole zod error. */
export async function parseValidatedBody<S extends z.ZodType>(event: H3Event, schema: S): Promise<z.output<S>> {
  return parseValidated(schema, await readBody(event, { strict: true }))
}
