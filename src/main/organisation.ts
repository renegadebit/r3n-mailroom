import { parse } from 'tldts'

/**
 * Providers whose addresses belong to unrelated people. Their senders are never grouped.
 * Matched without the ending, so `yahoo` covers yahoo.com and yahoo.co.uk. Listing a name that
 * is also a company is harmless: its senders are simply handled one by one.
 */
const PUBLIC_PROVIDERS = new Set(
  `gmail googlemail yahoo ymail rocketmail hotmail outlook live msn aol icloud me mac gmx web mail proton protonmail pm
   zoho zohomail yandex fastmail tutanota tuta hey btinternet btopenworld sky talktalk tiscali virginmedia virgin ntlworld
   blueyonder plusnet orange wanadoo freeserve comcast verizon att sbcglobal cox qq 163 126 naver free laposte libero t-online`.split(/\s+/)
)

/**
 * What groups a sender with others from the same organisation: the registered domain, so
 * `offers@mail.shop.co.uk` and `help@shop.co.uk` both give `shop.co.uk`. Addresses at public
 * providers, and anything without a domain, stand alone. Expects a normalised address.
 */
export function organisationOf(senderKey: string): string {
  const at = senderKey.lastIndexOf('@')
  if (at < 0) return senderKey
  const host = senderKey.slice(at + 1)
  const { domain, domainWithoutSuffix } = parse(host, { allowPrivateDomains: true })
  if (domainWithoutSuffix && PUBLIC_PROVIDERS.has(domainWithoutSuffix)) return senderKey
  return domain ?? (host || senderKey)
}
