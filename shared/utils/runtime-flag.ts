/**
 * Whether a runtime config flag is on. Nuxt parses `true` and `1` from the
 * environment but keeps words such as `off` or `no` as non-empty strings, so a
 * flag that guards something risky must not be read by truthiness.
 */
export function isFlagOn(value: unknown): boolean {
  return value === true || value === 1 || value === 'true' || value === '1'
}
