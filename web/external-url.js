export function isAllowedExternalUrl(urlString) {
  if (typeof urlString !== 'string' || !/^https:\/\/[^/?#\\\s]+/i.test(urlString)) return false
  if (/[\0-\x1f\x7f-\x9f\\\s]/.test(urlString) || !URL.canParse(urlString)) return false
  const url = new URL(urlString)
  return url.protocol === 'https:' && !!url.hostname && !url.username && !url.password
}
