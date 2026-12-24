/** Byte-sniffing and a bounded, SSRF-aware image downloader. */
import { lookup as dnsLookup } from 'node:dns/promises'
import { isIP } from 'node:net'

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36'
const MAX_REDIRECTS_DEFAULT = 4
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])

/**
 * Identify PNG, JPEG, GIF, or WebP from bytes; never trust a remote MIME header.
 * SVG and other active/unsupported formats return undefined.
 * @param {Uint8Array} data
 * @returns {'image/png'|'image/jpeg'|'image/gif'|'image/webp'|undefined}
 */
export function sniffImageMediaType(data) {
  if (data.length >= 8
    && data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47
    && data[4] === 0x0d && data[5] === 0x0a && data[6] === 0x1a && data[7] === 0x0a) return 'image/png'
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'image/jpeg'
  if (data.length >= 6) {
    const gif = String.fromCharCode(data[0], data[1], data[2], data[3], data[4], data[5])
    if (gif === 'GIF87a' || gif === 'GIF89a') return 'image/gif'
  }
  if (data.length >= 12
    && String.fromCharCode(data[0], data[1], data[2], data[3]) === 'RIFF'
    && String.fromCharCode(data[8], data[9], data[10], data[11]) === 'WEBP') return 'image/webp'
  return undefined
}

function ascii(data, start, length) {
  return String.fromCharCode(...data.subarray(start, start + length))
}

/**
 * Best-effort decoded dimensions used for pre-admission quality checks.
 * The attachment store still performs the authoritative full image decode.
 * @param {Uint8Array} data
 * @param {ReturnType<typeof sniffImageMediaType>} [mediaType]
 * @returns {{ width: number, height: number } | undefined}
 */
export function readImageDimensions(data, mediaType = sniffImageMediaType(data)) {
  if (mediaType === 'image/png') {
    if (data.length < 24 || ascii(data, 12, 4) !== 'IHDR') return undefined
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
    const width = view.getUint32(16)
    const height = view.getUint32(20)
    return width > 0 && height > 0 ? { width, height } : undefined
  }
  if (mediaType === 'image/gif') {
    if (data.length < 10) return undefined
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
    const width = view.getUint16(6, true)
    const height = view.getUint16(8, true)
    return width > 0 && height > 0 ? { width, height } : undefined
  }
  if (mediaType === 'image/jpeg') {
    if (data.length < 4) return undefined
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
    let offset = 2
    while (offset + 3 < data.length) {
      if (data[offset] !== 0xff) { offset += 1; continue }
      const marker = data[offset + 1]
      if (marker === 0xff) { offset += 1; continue }
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { offset += 2; continue }
      if (marker === 0xd9 || marker === 0xda || offset + 4 > data.length) break
      const length = view.getUint16(offset + 2)
      if (length < 2) break
      const isStartOfFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc
      if (isStartOfFrame) {
        if (offset + 9 > data.length) return undefined
        const height = view.getUint16(offset + 5)
        const width = view.getUint16(offset + 7)
        return width > 0 && height > 0 ? { width, height } : undefined
      }
      offset += 2 + length
    }
    return undefined
  }
  if (mediaType === 'image/webp') {
    if (data.length < 30) return undefined
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
    const chunk = ascii(data, 12, 4)
    if (chunk === 'VP8X') {
      const width = 1 + (data[24] | (data[25] << 8) | (data[26] << 16))
      const height = 1 + (data[27] | (data[28] << 8) | (data[29] << 16))
      return { width, height }
    }
    if (chunk === 'VP8 ') {
      const width = view.getUint16(26, true) & 0x3fff
      const height = view.getUint16(28, true) & 0x3fff
      return width > 0 && height > 0 ? { width, height } : undefined
    }
    if (chunk === 'VP8L') {
      const bits = view.getUint32(21, true)
      return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >> 14) & 0x3fff) }
    }
  }
  return undefined
}

function ipv4IsPrivate(address) {
  const parts = address.split('.').map(Number)
  if (parts.length !== 4 || parts.some(part => !Number.isInteger(part) || part < 0 || part > 255)) return true
  const [a, b, c] = parts
  return a === 0
    || a === 10
    || a === 127
    || (a === 100 && b >= 64 && b <= 127)
    || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 0 && c === 0)
    || (a === 192 && b === 0 && c === 2)
    || (a === 192 && b === 168)
    || (a === 198 && (b === 18 || b === 19))
    || (a === 198 && b === 51 && c === 100)
    || (a === 203 && b === 0 && c === 113)
    || a >= 224
}

function mappedIpv4(address) {
  const match = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/u.exec(address)
  if (!match) return undefined
  const high = Number.parseInt(match[1], 16)
  const low = Number.parseInt(match[2], 16)
  return [high >> 8, high & 0xff, low >> 8, low & 0xff].join('.')
}

/**
 * Conservatively reject loopback, RFC1918, link-local, CGNAT, multicast, and
 * other non-public ranges so search-derived URLs cannot reach local services.
 * @param {string} rawAddress IP literal, optionally bracketed
 * @returns {boolean}
 */
export function isPrivateAddress(rawAddress) {
  let address = rawAddress.trim().toLowerCase()
  if (address.startsWith('[') && address.endsWith(']')) address = address.slice(1, -1)
  if (address.includes('%')) address = address.split('%', 1)[0]
  if (isIP(address) === 4) return ipv4IsPrivate(address)
  if (isIP(address) !== 6) return true
  if (address.startsWith('::ffff:')) {
    const rest = address.slice(7)
    if (isIP(rest) === 4) return ipv4IsPrivate(rest)
    const dotted = mappedIpv4(address)
    if (dotted !== undefined) return ipv4IsPrivate(dotted)
    return true
  }
  const first = Number.parseInt(address.split(':')[0] || '0', 16)
  // Only global-unicast 2000::/3 is accepted. This also excludes ::/128, ::1,
  // IPv4-compatible forms, fc00::/7 ULA, fe80::/10 link-local, and multicast.
  return !(first >= 0x2000 && first <= 0x3fff)
}

async function assertPublicHost(hostname, lookup) {
  const host = hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname
  if (host.length === 0) throw new Error('Image URL has no hostname')
  if (isIP(host) !== 0) {
    if (isPrivateAddress(host)) throw new Error('Image URL resolves to a non-public address')
    return
  }
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new Error('Image URL uses a private hostname')
  }
  let addresses
  try {
    addresses = await lookup(host, { all: true, verbatim: true })
  } catch (error) {
    throw new Error(`Cannot resolve image host ${host}: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (!Array.isArray(addresses) || addresses.length === 0) throw new Error(`Cannot resolve image host ${host}`)
  for (const entry of addresses) {
    const address = typeof entry === 'string' ? entry : entry?.address
    if (typeof address !== 'string' || isPrivateAddress(address)) {
      throw new Error('Image URL resolves to a non-public address')
    }
  }
}

/**
 * Fail closed on non-HTTPS schemes, credentials in URLs, and non-public hosts.
 * @param {string|URL} input
 * @param {{ lookup?: typeof dnsLookup }} [options]
 * @returns {Promise<URL>}
 */
export async function assertSafeImageUrl(input, { lookup = dnsLookup, allowHttp = false, allowPrivateHosts = false } = {}) {
  let url
  try {
    url = input instanceof URL ? new URL(input.href) : new URL(input)
  } catch {
    throw new Error('Image URL is not a valid URL')
  }
  if (url.protocol !== 'https:' && !(allowHttp && url.protocol === 'http:')) throw new Error('Image URL must use HTTPS')
  if (url.username !== '' || url.password !== '') throw new Error('Image URL must not embed credentials')
  if (!allowPrivateHosts && url.port !== '' && url.port !== '443') throw new Error('Image URL uses an unsupported port')
  if (!allowPrivateHosts) await assertPublicHost(url.hostname, lookup)
  return url
}

function joinAbort(external, timeoutMs) {
  const timeout = AbortSignal.timeout(timeoutMs)
  if (external === undefined) return { signal: timeout, timeout }
  return { signal: AbortSignal.any([external, timeout]), timeout }
}

export async function readBoundedBytes(response, maxBytes) {
  const declared = Number(response.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel().catch(() => {})
    throw new Error('Image exceeds the byte limit')
  }
  if (response.body === null) throw new Error('Image response has no body')
  const reader = response.body.getReader()
  const chunks = []
  let total = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (value === undefined) continue
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel().catch(() => {})
        throw new Error('Image exceeds the byte limit')
      }
      chunks.push(Buffer.from(value))
    }
  } finally {
    reader.releaseLock()
  }
  if (total === 0) throw new Error('Image response is empty')
  return Buffer.concat(chunks, total)
}

/**
 * Download one image with manual redirects, per-hop public-address checks, a
 * wall-clock timeout, a hard byte ceiling, and byte-level format detection.
 * @param {string} inputUrl
 * @param {{
 *   signal?: AbortSignal,
 *   timeoutMs?: number,
 *   maxBytes?: number,
 *   maxRedirects?: number,
 *   fetchImpl?: typeof fetch,
 *   lookup?: typeof dnsLookup,
 *   headers?: Record<string, string>,
 *   allowHttp?: boolean,
 *   allowPrivateHosts?: boolean,
 * }} [options]
 * @returns {Promise<{ data: Uint8Array, mediaType: 'image/png'|'image/jpeg'|'image/gif'|'image/webp', width?: number, height?: number, finalUrl: string }>}
 */
export async function downloadImage(inputUrl, options = {}) {
  const {
    signal: external,
    timeoutMs = 15000,
    maxBytes = 8 * 1024 * 1024,
    maxRedirects = MAX_REDIRECTS_DEFAULT,
    fetchImpl = globalThis.fetch,
    lookup = dnsLookup,
    headers = {},
    allowHttp = false,
    allowPrivateHosts = false,
  } = options
  if (typeof fetchImpl !== 'function') throw new Error('No fetch implementation is available')
  let current = inputUrl
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const safeUrl = await assertSafeImageUrl(current, { lookup, allowHttp, allowPrivateHosts })
    const { signal } = joinAbort(external, timeoutMs)
    let response
    try {
      response = await fetchImpl(safeUrl.href, {
        method: 'GET',
        redirect: 'manual',
        signal,
        headers: {
          'accept': 'image/avif,image/webp,image/apng,image/png,image/jpeg,image/*,*/*;q=0.8',
          'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
          'referer': 'https://cn.bing.com/',
          'user-agent': USER_AGENT,
          ...headers,
        },
      })
    } catch (error) {
      if (error instanceof Error && error.name === 'TimeoutError') throw new Error('Image download timed out')
      throw error
    }
    if (REDIRECT_STATUSES.has(response.status)) {
      const location = response.headers.get('location')
      await response.body?.cancel().catch(() => {})
      if (!location) throw new Error(`Image redirect ${response.status} has no location`)
      if (hop === maxRedirects) throw new Error('Too many image redirects')
      current = new URL(location, safeUrl).href
      continue
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {})
      throw new Error(`Image request failed with HTTP ${response.status}`)
    }
    let buffer
    try {
      buffer = await readBoundedBytes(response, maxBytes)
    } catch (error) {
      if (error instanceof Error && error.name === 'TimeoutError') throw new Error('Image download timed out')
      throw error
    }
    const mediaType = sniffImageMediaType(buffer)
    if (mediaType === undefined) throw new Error('Response is not a supported PNG, JPEG, GIF, or WebP image')
    const dimensions = readImageDimensions(buffer, mediaType)
    const data = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength)
    return {
      data,
      mediaType,
      ...dimensions === undefined ? {} : { width: dimensions.width, height: dimensions.height },
      finalUrl: safeUrl.href,
    }
  }
  throw new Error('Too many image redirects')
}
