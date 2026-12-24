/** Web image discovery: Baidu Images first, Bing Images as an automatic fallback. */
import { lookup as dnsLookup } from 'node:dns/promises'
import { ERROR_CODES, PicturesError, errorMessage } from './errors.js'
import { downloadImage } from './http.js'
import { queryTerms, truncateTitle } from './intent.js'

const PAGE_HEADERS = Object.freeze({
  'accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
  'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
})
const EXTENSIONS = Object.freeze({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' })
const LOW_QUALITY_HOSTS = [
  'alamy.', 'shutterstock.', 'dreamstime.', '123rf.', 'depositphotos.', 'istockphoto.', 'gettyimages.',
  'vecteezy.', '699pic.com', '58pic.com', '588ku.com', 'tukuppt.com', 'nipic.com', 'hellorf.', 'veer.com',
  'vcg.com', 'huitu.com', '51miz.com', 'ibaotu.com',
]
const LOW_QUALITY_URL = /(?:^|[\/_-])(?:thumb(?:nail)?|small|watermark|sample|preview|comp)(?:[\/_.-]|$)|_wh\d+(?:\.|$)|w\d+h\d+/iu
const STOP_TOKENS = new Set([
  'a', 'an', 'the', 'of', 'on', 'in', 'at', 'to', 'for', 'with', 'and', 'or', 'from', 'by', 'is', 'are', 'be',
  'photo', 'photos', 'photograph', 'photography', 'picture', 'pictures', 'image', 'images', 'stock', 'hd', 'high',
  'quality', 'realistic', 'photorealistic', 'natural', 'wallpaper', 'wallpapers', 'background', 'backgrounds',
  '4k', '8k', 'closeup', 'close', 'up', 'view', 'shot', 'pic', 'free', 'download', 'best',
  '照片', '图片', '实拍', '高清', '壁纸', '素材', '摄影', '大全', '免费', '下载', '上的', '中的', '上的的', '一个', '一只', '一张', '一张图',
])
// Semantic categories that are known to be caused by search engines matching a
// single colour character. A title in these categories is never a valid photo
// for a request that mentions an animal/object.
const IRRELEVANT_TITLE = /怎么读|笔顺|组词|拼音|字典解释|汉字字典|笔画顺序|书法字帖|植物大熊猫|植物中的大熊猫|植物界的大熊猫|shades of (?:red|blue|green|pink|color)|color names with|hex,\s*rgb|cmyk|color palette|colour chart/iu

function decodeEntities(value) {
  return value
    .replaceAll('&quot;', '"')
    .replaceAll('&#34;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&apos;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&')
}

function clip(value, max) {
  const chars = Array.from(value)
  return chars.length <= max ? value : `${chars.slice(0, max - 1).join('')}…`
}

function cleanText(value, max) {
  if (typeof value !== 'string') return ''
  const plain = decodeEntities(value)
    .replace(/<[^>]*>/gu, ' ')
    .replace(/[\u0000-\u001f\u007f]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
  return clip(plain, max)
}

function httpUrl(value, { upgrade = true } = {}) {
  if (typeof value !== 'string') return undefined
  let text = decodeEntities(value.trim())
  if (text.startsWith('//')) text = `https:${text}`
  if (!/^https?:\/\//iu.test(text)) return undefined
  if (upgrade && text.startsWith('http://')) text = `https://${text.slice('http://'.length)}`
  try {
    const url = new URL(text)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined
    if (url.username !== '' || url.password !== '') return undefined
    return url.href
  } catch {
    return undefined
  }
}

function displayHost(value) {
  if (typeof value !== 'string') return undefined
  const host = value.trim().toLowerCase().replace(/^www\./u, '')
  return host.length === 0 ? undefined : clip(host, 120)
}

/**
 * Display-only hostname; deliberately not an eTLD+1 claim.
 * @param {string|undefined} value
 */
export function domainOf(value) {
  if (typeof value !== 'string' || value.length === 0) return undefined
  try {
    const host = new URL(value).hostname.toLowerCase().replace(/^www\./u, '')
    return host.length === 0 ? undefined : host
  } catch {
    return undefined
  }
}

/**
 * Build the Bing image-results page URL.
 * @param {string} query
 * @param {{ search: { endpoint: string, market: string } }} config
 */
export function buildBingUrl(query, config) {
  const url = new URL(config.search.endpoint)
  url.searchParams.set('q', query)
  url.searchParams.set('form', 'HDRSC3')
  url.searchParams.set('first', '1')
  url.searchParams.set('mkt', config.search.market)
  url.searchParams.set('adlt', 'strict')
  return url.href
}

/**
 * Build the Baidu Images JSON endpoint URL. Baidu's semantic results tend to
 * be better than Bing's for multi-word Chinese queries.
 * @param {string} query
 * @param {{ search: { baiduEndpoint: string } }} config
 */
export function buildBaiduUrl(query, config) {
  const url = new URL(config.search.baiduEndpoint)
  const params = {
    tn: 'resultjson_com', ipn: 'rj', ct: '201326592', fp: 'result', queryWord: query, cl: '2', lm: '-1',
    ie: 'utf-8', oe: 'utf-8', st: '-1', ic: '0', word: query, face: '0', istype: '2', nc: '1', pn: '0', rn: '30',
  }
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value)
  return url.href
}

/**
 * Extract image results embedded as `m="..."` attributes in Bing HTML.
 * @param {string} html
 */
export function extractBingCandidates(html) {
  if (typeof html !== 'string' || html.length === 0) return []
  const seen = new Set()
  const candidates = []
  for (const match of html.matchAll(/\bm="([^"]+)"/gu)) {
    let record
    try {
      record = JSON.parse(decodeEntities(match[1]))
    } catch {
      continue
    }
    if (record === null || typeof record !== 'object') continue
    const murl = httpUrl(record.murl)
    if (murl === undefined) continue
    const turl = httpUrl(record.turl)
    const purl = httpUrl(record.purl, { upgrade: false })
    const key = typeof record.md5 === 'string' && record.md5.length > 0 ? record.md5 : murl
    if (seen.has(key)) continue
    seen.add(key)
    const domain = domainOf(purl ?? murl)
    const title = cleanText(record.t, 160)
    const snippet = cleanText(record.desc, 240)
    candidates.push({
      murl,
      ...(turl === undefined ? {} : { turl }),
      ...(purl === undefined ? {} : { purl }),
      title,
      snippet,
      ...(domain === undefined ? {} : { domain }),
    })
  }
  return candidates
}

function relevance(candidate, terms) {
  if (terms.length === 0) return 0
  const haystack = `${candidate.title} ${candidate.snippet}`.normalize('NFKC').toLocaleLowerCase()
  let matched = 0
  for (const term of terms) {
    if (haystack.includes(term)) matched += 1
  }
  return Math.min(4, matched)
}

/**
 * Extract small, language-tolerant semantic anchors from a natural-language
 * query: Latin words (minus generic media words) and overlapping bigrams from
 * CJK runs. These power a conservative relevance gate and light ranking nudge;
 * they are not a replacement for a real vision check.
 * @param {string} query
 * @returns {{ tokens: string[], ascii: string[] }}
 */
export function semanticTokens(query) {
  const normalized = query.normalize('NFKC').toLocaleLowerCase()
  const tokens = new Set()
  const ascii = new Set()
  for (const match of normalized.matchAll(/[\p{Script=Latin}\p{Nd}]+/gu)) {
    const word = match[0]
    if (word.length >= 2 && !STOP_TOKENS.has(word)) {
      tokens.add(word)
      ascii.add(word)
    }
  }
  for (const match of normalized.matchAll(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+/gu)) {
    const chars = Array.from(match[0])
    if (chars.length === 1) {
      if (!STOP_TOKENS.has(chars[0])) tokens.add(chars[0])
      continue
    }
    for (let index = 0; index < chars.length - 1; index += 1) {
      const gram = chars[index] + chars[index + 1]
      if (!STOP_TOKENS.has(gram)) tokens.add(gram)
    }
  }
  return { tokens: [...tokens], ascii: [...ascii] }
}

function matchedTokenCount(candidate, tokens) {
  const haystack = `${candidate.title} ${candidate.snippet}`.normalize('NFKC').toLocaleLowerCase()
  let matched = 0
  for (const token of tokens) {
    if (haystack.includes(token)) matched += 1
  }
  return matched
}

/**
 * Reject candidates whose titles are clearly off-topic (dictionary characters,
 * colour charts, plant articles) and require real semantic overlap with the
 * query when content words exist. Latin queries with two or more content words
 * need at least two hits, so a generic "Shades of Red" page cannot satisfy a
 * "red panda …" request by matching the single word "red".
 * @param {{ title: string, snippet?: string }} candidate
 * @param {string} query
 * @returns {boolean}
 */
export function passesRelevanceGate(candidate, query) {
  if (IRRELEVANT_TITLE.test(candidate.title || '')) return false
  const { tokens, ascii } = semanticTokens(query)
  if (tokens.length === 0) return true
  let matched = 0
  const haystack = `${candidate.title || ''} ${candidate.snippet || ''}`.normalize('NFKC').toLocaleLowerCase()
  for (const token of tokens) {
    if (haystack.includes(token)) matched += 1
  }
  if (matched === 0) return false
  if (ascii.length >= 2) {
    let asciiMatched = 0
    for (const token of ascii) {
      if (haystack.includes(token)) asciiMatched += 1
    }
    return asciiMatched >= 2
  }
  return true
}

function scoreCandidate(candidate, index, query, { baidu = false } = {}) {
  const host = candidate.domain ?? ''
  const terms = queryTerms(query)
  const semantic = semanticTokens(query).tokens
  const semanticHits = matchedTokenCount(candidate, semantic)
  let score = -index * (baidu ? 0.35 : 0.25) + relevance(candidate, terms) * 0.9 + semanticHits * 0.45
  if (LOW_QUALITY_HOSTS.some(fragment => host.includes(fragment))) score -= 8
  if (LOW_QUALITY_URL.test(candidate.murl)) score -= 2.5
  if (candidate.murl.startsWith('https://')) score += 0.1
  if (candidate.turl !== undefined) score += 0.05
  if (baidu) {
    if (candidate.murl !== candidate.turl && candidate.turl !== undefined) score += 0.25
    if ((candidate.width ?? 0) >= 1000) score += 0.3
  }
  return score
}

/**
 * Keep Bing's relevance order as the primary signal, with light adjustments.
 * @param {ReturnType<typeof extractBingCandidates>} candidates
 * @param {string} query
 */
export function rankBingCandidates(candidates, query) {
  return candidates.map((candidate, index) => ({ candidate, index, score: scoreCandidate(candidate, index, query) }))
    .sort((a, b) => b.score - a.score || a.index - b.index).map(entry => entry.candidate)
}

/**
 * Baidu sometimes emits JavaScript-style `\'` escapes that strict JSON rejects.
 * Repair only those invalid escapes and parse the payload.
 * @param {string} text
 */
export function parseBaiduPayload(text) {
  if (typeof text !== 'string') throw new Error('Baidu Images returned a non-text response')
  let value = text.replace(/^\uFEFF/u, '').trim()
  if (value.length === 0) throw new Error('Baidu Images returned an empty response')
  try {
    return JSON.parse(value)
  } catch {}
  value = value.replace(/\\'/gu, "'").replace(/\\(?!["\\/bfnrtu])/gu, '')
  return JSON.parse(value)
}

/**
 * Normalize Baidu's `acjson` result records. The preferred original URL comes
 * from `replaceUrl[].ObjURL`; Baidu's own cached thumbnail is the fallback.
 * @param {any} payload parsed Baidu response
 */
export function extractBaiduCandidates(payload) {
  const data = Array.isArray(payload?.data) ? payload.data : []
  const seen = new Set()
  const candidates = []
  for (const item of data) {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) continue
    const replaced = Array.isArray(item.replaceUrl) && item.replaceUrl.length > 0 && item.replaceUrl[0] && typeof item.replaceUrl[0] === 'object'
      ? item.replaceUrl[0]
      : {}
    const replacedWith = Array.isArray(item.replaceUrl) ? item.replaceUrl.find(entry => entry && typeof entry === 'object' && (entry.ObjURL || entry.ObjUrl)) : undefined
    const original = httpUrl(replacedWith?.ObjURL ?? replacedWith?.ObjUrl ?? replaced.ObjURL ?? replaced.ObjUrl)
    const thumb = httpUrl(item.thumbURL ?? item.middleURL ?? item.hoverURL)
    const image = original ?? thumb
    if (image === undefined) continue
    if (seen.has(original ?? thumb) || (thumb !== undefined && seen.has(thumb))) continue
    if (original !== undefined) seen.add(original)
    if (thumb !== undefined) seen.add(thumb)
    const rawPage = replacedWith?.FromURL ?? replacedWith?.FromUrl ?? replaced.FromURL ?? replaced.FromUrl ?? item.fromJumpUrl ?? item.fromURL
    const purl = httpUrl(rawPage, { upgrade: false })
    const domain = displayHost(item.fromURLHost) ?? domainOf(purl ?? image)
    const title = cleanText(item.fromPageTitleEnc || item.hoverTitle || item.fromPageTitle || '', 160)
    const width = Number(item.width)
    const height = Number(item.height)
    candidates.push({
      murl: image,
      ...(original !== undefined && thumb !== undefined && original !== thumb ? { turl: thumb } : {}),
      ...(purl === undefined ? {} : { purl }),
      title,
      snippet: '',
      ...(domain === undefined ? {} : { domain }),
      ...(Number.isFinite(width) && width > 0 ? { width: Math.round(width) } : {}),
      ...(Number.isFinite(height) && height > 0 ? { height: Math.round(height) } : {}),
    })
  }
  return candidates
}

/**
 * Demote known stock/watermark previews and reward Baidu's declared large
 * originals and query overlap while retaining its semantic ordering.
 * @param {ReturnType<typeof extractBaiduCandidates>} candidates
 * @param {string} query
 */
export function rankBaiduCandidates(candidates, query) {
  return candidates.map((candidate, index) => ({ candidate, index, score: scoreCandidate(candidate, index, query, { baidu: true }) }))
    .sort((a, b) => b.score - a.score || a.index - b.index).map(entry => entry.candidate)
}

function combinedSignal(signal, timeoutMs) {
  const timeout = AbortSignal.timeout(timeoutMs)
  return signal === undefined ? timeout : AbortSignal.any([signal, timeout])
}

async function fetchBingHtml(query, config, { signal, fetchImpl }) {
  const response = await fetchImpl(buildBingUrl(query, config), {
    method: 'GET',
    redirect: 'follow',
    signal: combinedSignal(signal, config.search.timeoutMs),
    headers: PAGE_HEADERS,
  })
  if (!response.ok) {
    await response.body?.cancel().catch(() => {})
    throw new Error(`Bing Images returned HTTP ${response.status}`)
  }
  const html = await response.text()
  if (html.length > 3_000_000) throw new Error('Bing Images returned an unexpectedly large page')
  return html
}

async function fetchBaiduPayload(query, config, { signal, fetchImpl }) {
  const response = await fetchImpl(buildBaiduUrl(query, config), {
    method: 'GET',
    redirect: 'follow',
    signal: combinedSignal(signal, config.search.timeoutMs),
    headers: { ...PAGE_HEADERS, accept: 'application/json,text/plain,*/*', referer: 'https://image.baidu.com/' },
  })
  if (!response.ok) {
    await response.body?.cancel().catch(() => {})
    throw new Error(`Baidu Images returned HTTP ${response.status}`)
  }
  const text = await response.text()
  if (text.length > 4_000_000) throw new Error('Baidu Images returned an unexpectedly large response')
  return parseBaiduPayload(text)
}

/**
 * Download and save ranked candidates. Originals are attempted for every
 * candidate before Bing's smaller cached thumbnail is used as a fallback.
 */
async function collectRanked({ provider, ranked, query, count, config, attachments, signal, deps = {} }) {
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch
  const lookup = deps.lookup ?? dnsLookup
  const saveImage = deps.saveImage ?? (input => attachments.saveImage(input))
  const abortError = () => signal?.reason instanceof Error ? signal.reason : new Error('Picture search was aborted')
  const images = []
  const used = new Set()
  let attempts = 0
  let lastFailure = ''

  async function tryCandidate(index, fallback) {
    const candidate = ranked[index]
    const url = fallback ? candidate.turl : candidate.murl
    if (url === undefined || signal?.aborted || attempts >= config.search.maxAttempts) return
    attempts += 1
    try {
      const downloaded = await downloadImage(url, {
        fetchImpl,
        lookup,
        signal,
        timeoutMs: config.search.timeoutMs,
        maxBytes: config.search.maxBytes,
        maxRedirects: config.search.maxRedirects,
      })
      if (downloaded.width !== undefined && downloaded.width < config.search.minWidth) {
        lastFailure = `image is only ${downloaded.width}px wide`
        return
      }
      if (downloaded.height !== undefined && downloaded.height < config.search.minHeight) {
        lastFailure = `image is only ${downloaded.height}px tall`
        return
      }
      const ordinal = images.length + 1
      const extension = EXTENSIONS[downloaded.mediaType]
      let attachment
      try {
        attachment = await saveImage({ data: downloaded.data, mediaType: downloaded.mediaType, name: `chat-picture-${ordinal}.${extension}` })
      } catch (error) {
        lastFailure = `attachment admission refused the image: ${errorMessage(error)}`
        return
      }
      if (attachment === null || typeof attachment !== 'object' || typeof attachment.attachmentId !== 'string') {
        lastFailure = 'attachment store returned an invalid reference'
        return
      }
      used.add(index)
      const title = candidate.title.length > 0 ? truncateTitle(candidate.title, 120) : `${truncateTitle(query, 64)} · 图 ${ordinal}`
      images.push({
        attachment,
        title,
        ...(candidate.purl === undefined ? {} : { pageUrl: candidate.purl }),
        ...(candidate.domain === undefined ? {} : { domain: candidate.domain }),
        ...(fallback ? { fallbackThumbnail: true } : {}),
      })
    } catch (error) {
      if (signal?.aborted) throw abortError()
      lastFailure = errorMessage(error)
    }
  }

  for (let index = 0; index < ranked.length && images.length < count; index += 1) {
    if (attempts >= config.search.maxAttempts) break
    await tryCandidate(index, false)
  }
  for (let index = 0; index < ranked.length && images.length < count; index += 1) {
    if (attempts >= config.search.maxAttempts) break
    if (!used.has(index) && ranked[index].turl !== undefined) await tryCandidate(index, true)
  }
  if (signal?.aborted) throw abortError()
  if (images.length === 0) {
    const suffix = lastFailure.length > 0 ? ` (last error: ${clip(lastFailure, 180)})` : ''
    throw new PicturesError(`No downloadable, high-enough-resolution web images were found for "${truncateTitle(query, 80)}"${suffix}`, ERROR_CODES.NO_IMAGES)
  }
  return { provider, images, attempts }
}

async function searchBing(input) {
  const { query, count, config, signal, deps = {} } = input
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch
  let html
  try {
    html = await fetchBingHtml(query, config, { signal, fetchImpl })
  } catch (error) {
    if (signal?.aborted) throw error
    throw new PicturesError(`Web image search failed: ${errorMessage(error)}`, ERROR_CODES.SEARCH_FAILED, { cause: error })
  }
  const ranked = rankBingCandidates(extractBingCandidates(html).filter(candidate => passesRelevanceGate(candidate, query)), query)
  if (ranked.length === 0) {
    throw new PicturesError('Web image search returned no usable image results; try a simpler or broader query', ERROR_CODES.NO_IMAGES)
  }
  return collectRanked({ provider: 'bing-images', ranked, query, count, config, attachments: input.attachments, signal, deps })
}

async function searchBaidu(input) {
  const { query, count, config, signal, deps = {} } = input
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch
  let payload
  try {
    payload = await fetchBaiduPayload(query, config, { signal, fetchImpl })
  } catch (error) {
    if (signal?.aborted) throw error
    throw new PicturesError(`Web image search failed: ${errorMessage(error)}`, ERROR_CODES.SEARCH_FAILED, { cause: error })
  }
  const candidates = extractBaiduCandidates(payload).filter(candidate =>
    (candidate.width === undefined || candidate.width >= config.search.minWidth)
    && (candidate.height === undefined || candidate.height >= config.search.minHeight),
  ).filter(candidate => passesRelevanceGate(candidate, query))
  const ranked = rankBaiduCandidates(candidates, query)
  if (ranked.length === 0) {
    throw new PicturesError('Web image search returned no usable image results; try a simpler or broader query', ERROR_CODES.NO_IMAGES)
  }
  return collectRanked({ provider: 'baidu-images', ranked, query, count, config, attachments: input.attachments, signal, deps })
}

/**
 * Search the web for usable images, download them, and commit them as durable
 * attachments. `auto` tries Baidu first (better multi-word semantics in the
 * target region) and falls back to Bing if Baidu is unavailable or yields none.
 * @param {{
 *   query: string,
 *   count: number,
 *   config: ReturnType<typeof import('./config.js').normalizeConfig>,
 *   attachments: { saveImage: (input: {data: Uint8Array, mediaType: string, name?: string}) => Promise<any> },
 *   signal?: AbortSignal,
 *   deps?: { fetchImpl?: typeof fetch, lookup?: typeof dnsLookup, saveImage?: (input: any) => Promise<any> },
 * }} input
 */
export async function searchImages(input) {
  const configured = input.config.search.provider
  const providers = configured === 'auto' ? ['baidu', 'bing'] : [configured]
  let lastError
  for (const provider of providers) {
    if (input.signal?.aborted) throw input.signal.reason instanceof Error ? input.signal.reason : new Error('Picture search was aborted')
    try {
      const result = await (provider === 'baidu' ? searchBaidu(input) : searchBing(input))
      if (result.images.length > 0) return result
    } catch (error) {
      if (input.signal?.aborted) throw error
      lastError = error
      if (configured !== 'auto') throw error
    }
  }
  if (lastError !== undefined) throw lastError
  throw new PicturesError('Web image search returned no usable image results', ERROR_CODES.NO_IMAGES)
}
