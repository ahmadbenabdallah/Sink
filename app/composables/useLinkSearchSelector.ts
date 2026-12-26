import { createLinkSearchResolver } from '#shared/utils/link-search'

/** Turns the text of a link search box into the lookup to request, or undefined when it is blank. */
export function useLinkSearchSelector() {
  const { slugRegex, reserveSlug } = useAppConfig()

  return createLinkSearchResolver({
    origins: [useRequestURL().origin, useRuntimeConfig().public.siteUrl],
    slugRegex,
    reserveSlug,
  })
}
