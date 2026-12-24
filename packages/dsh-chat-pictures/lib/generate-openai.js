/** OpenAI-compatible Images API provider (`POST {baseUrl}/images/generations`). */
import { ERROR_CODES, PicturesError, errorMessage } from './errors.js'
import { sanitizeCommandOutput } from './generate-cli.js'
import { downloadImage, readBoundedBytes, sniffImageMediaType } from './http.js'
import { truncateTitle } from './intent.js'

const EXTENSIONS = Object.freeze({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' })
const MAX_ERROR_RESPONSE_BYTES = 256 * 1024
const MAX_IMAGE_RESPONSE_BYTES = 40 * 1024 * 1024
const FALLBACK_IMAGE_BYTES = 20 * 1024 * 1024

/**
 * Resolve the bearer token from the Harness credential service first and then
 * from the Host process environment. The value never leaves the Host.
 * @param {any} ctx Host plugin context (credentials is optional)
 * @param {string} name environment-variable style credential reference
 * @param {{ resolveApiKey?: (name: string) => string | undefined | Promise<string | undefined> }} [deps]
 * @param {Record<string,string|undefined>} [env]
 */
export async function resolveApiKey(ctx, name, deps = {}, env = process.env) {
  if (deps.resolveApiKey !== undefined) {
    const injected = await deps.resolveApiKey(name)
    return typeof injected === 'string' && injected.trim().length > 0 ? injected.trim() : undefined
  }
  const credentials = ctx !== null && ctx !== undefined && typeof ctx.get === 'function' ? ctx.get('credentials') : undefined
  if (credentials !== undefined && credentials !== null && typeof credentials.resolve === 'function') {
    try {
      const resolved = await credentials.resolve(name)
      if (resolved !== null && resolved !== undefined && typeof resolved.value === 'string' && resolved.value.trim().length > 0) {
        return resolved.value.trim()
      }
    } catch {
      // Fall through to the host environment. A missing credential store must
      // not prevent an explicitly exported environment variable from working.
    }
  }
  const value = env[name]
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined
}

/**
 * Join the configured API base with the endpoint path without dropping a path
 * prefix such as `/v1`.
 * @param {string} baseUrl
 * @param {string} endpoint
 */
export function buildImagesEndpoint(baseUrl, endpoint) {
  const base = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`
  return new URL(endpoint.replace(/^\/+/u, ''), base).href
}

function errorDetail(text) {
  if (typeof text !== 'string' || text.trim().length === 0) return ''
  try {
    const parsed = JSON.parse(text)
    const message = parsed?.error?.message ?? parsed?.message ?? parsed?.error
    if (typeof message === 'string' && message.trim().length > 0) return sanitizeCommandOutput(message, 360)
  } catch {}
  return sanitizeCommandOutput(text, 360)
}

function base64Bytes(value) {
  if (typeof value !== 'string') return undefined
  let raw = value.trim()
  if (raw.length === 0) return undefined
  if (raw.startsWith('data:')) {
    const comma = raw.indexOf(',')
    if (comma < 0) return undefined
    raw = raw.slice(comma + 1)
  }
  try {
    const buffer = Buffer.from(raw, 'base64')
    return buffer.length === 0 ? undefined : new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength)
  } catch {
    return undefined
  }
}

/**
 * Generate images through an OpenAI-compatible Images API and persist every
 * usable result as a durable attachment. Supports both `b64_json` and `url`
 * response items; no SDK dependency is required.
 * @param {{
 *   prompt: string,
 *   count: number,
 *   title: string,
 *   aspect: string,
 *   config: ReturnType<typeof import('./config.js').normalizeConfig>,
 *   attachments: { saveImage: (input: {data: Uint8Array, mediaType: string, name?: string}) => Promise<any>, imageLimits?: { maxImageBytes?: number } },
 *   signal?: AbortSignal,
 *   ctx?: any,
 *   deps?: {
 *     fetchImpl?: typeof fetch,
 *     lookup?: any,
 *     resolveApiKey?: (name: string) => string | undefined | Promise<string | undefined>,
 *     saveImage?: (input: any) => Promise<any>,
 *   },
 * }} input
 */
export async function generateWithOpenAI({ prompt, count, title, aspect, config, attachments, signal, ctx, deps = {} }) {
  const settings = config.generation.openai
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch
  const saveImage = deps.saveImage ?? (input => attachments.saveImage(input))
  const apiKey = await resolveApiKey(ctx, settings.apiKeyEnv, deps)
  if (apiKey === undefined) {
    throw new PicturesError(
      `AI image generation is unavailable: no API key was found for ${settings.apiKeyEnv}. Put the key in the DSH credential store or export it in the Host environment, or switch generation.provider to "bailian-cli". Web image search is still available with source:"search".`,
      ERROR_CODES.GENERATION_UNAVAILABLE,
    )
  }

  let endpoint
  try {
    endpoint = buildImagesEndpoint(settings.baseUrl, settings.endpoint)
  } catch (error) {
    throw new PicturesError(`AI image generation is unavailable: invalid Images API endpoint (${errorMessage(error)})`, ERROR_CODES.GENERATION_UNAVAILABLE, { cause: error })
  }
  const base = new URL(settings.baseUrl)
  const body = {
    model: settings.model,
    prompt,
    n: count,
    size: settings.sizes[aspect] ?? settings.sizes.landscape,
  }
  if (settings.quality.length > 0) body.quality = settings.quality
  if (settings.responseFormat.length > 0) body.response_format = settings.responseFormat

  const timeout = AbortSignal.timeout(config.generation.timeoutMs)
  const combined = signal === undefined ? timeout : AbortSignal.any([signal, timeout])
  let response
  try {
    response = await fetchImpl(endpoint, {
      method: 'POST',
      redirect: 'error',
      signal: combined,
      headers: {
        'authorization': `Bearer ${apiKey}`,
        'content-type': 'application/json',
        'accept': 'application/json',
        'user-agent': 'dsh-chat-pictures/0.1',
      },
      body: JSON.stringify(body),
    })
  } catch (error) {
    if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : error
    if (timeout.aborted || error?.name === 'TimeoutError') {
      throw new PicturesError(`AI image generation failed: the Images API request timed out after ${Math.round(config.generation.timeoutMs / 1000)}s.`, ERROR_CODES.GENERATION_FAILED, { cause: error })
    }
    const cause = error?.cause?.code ?? error?.cause?.message
    throw new PicturesError(`AI image generation failed: request error${cause ? ` (${sanitizeCommandOutput(String(cause), 160)})` : ''}.`, ERROR_CODES.GENERATION_FAILED, { cause: error })
  }

  if (!response.ok) {
    let detail = ''
    try {
      const raw = await readBoundedBytes(response, MAX_ERROR_RESPONSE_BYTES)
      detail = errorDetail(new TextDecoder().decode(raw))
    } catch {}
    throw new PicturesError(`AI image generation failed: HTTP ${response.status}${detail ? ` — ${detail}` : ''}`, ERROR_CODES.GENERATION_FAILED)
  }
  let text
  try {
    const raw = await readBoundedBytes(response, MAX_IMAGE_RESPONSE_BYTES)
    text = new TextDecoder().decode(raw)
  } catch (error) {
    if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : error
    throw new PicturesError(`AI image generation failed: could not read the Images API response (${sanitizeCommandOutput(errorMessage(error), 180)}).`, ERROR_CODES.GENERATION_FAILED, { cause: error })
  }
  let payload
  try {
    payload = JSON.parse(text)
  } catch (error) {
    throw new PicturesError('AI image generation failed: the Images API returned invalid JSON.', ERROR_CODES.GENERATION_FAILED, { cause: error })
  }
  if (payload?.error !== undefined && !Array.isArray(payload?.data)) {
    const message = errorDetail(text) || 'unknown provider error'
    throw new PicturesError(`AI image generation failed: ${message}`, ERROR_CODES.GENERATION_FAILED)
  }
  if (!Array.isArray(payload?.data) || payload.data.length === 0) {
    throw new PicturesError('AI image generation failed: the Images API returned no image data.', ERROR_CODES.GENERATION_FAILED)
  }

  const images = []
  let lastFailure = ''
  const maxImageBytes = Math.min(
    typeof attachments?.imageLimits?.maxImageBytes === 'number' && attachments.imageLimits.maxImageBytes > 0
      ? attachments.imageLimits.maxImageBytes
      : FALLBACK_IMAGE_BYTES,
    FALLBACK_IMAGE_BYTES,
  )
  for (const [index, item] of payload.data.entries()) {
    if (images.length >= count) break
    if (item === null || typeof item !== 'object') continue
    let downloaded
    try {
      if (typeof item.b64_json === 'string' && item.b64_json.trim().length > 0) {
        const data = base64Bytes(item.b64_json)
        if (data === undefined) { lastFailure = 'the provider returned invalid base64 data'; continue }
        const mediaType = sniffImageMediaType(data)
        if (mediaType === undefined) { lastFailure = 'the provider returned an unsupported image format'; continue }
        downloaded = { data, mediaType }
      } else if (typeof item.url === 'string' && item.url.trim().length > 0) {
        let url
        try {
          url = new URL(item.url.trim(), base).href
        } catch {
          lastFailure = 'the provider returned an invalid image URL'
          continue
        }
        downloaded = await downloadImage(url, {
          fetchImpl,
          lookup: deps.lookup,
          signal,
          timeoutMs: config.generation.timeoutMs,
          maxBytes: maxImageBytes,
          maxRedirects: config.search.maxRedirects,
          allowHttp: base.protocol === 'http:',
          allowPrivateHosts: true,
        })
      } else {
        lastFailure = 'an image item had neither b64_json nor url'
        continue
      }
      if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : new Error('Image generation was aborted')
      const ordinal = images.length + 1
      const attachment = await saveImage({
        data: downloaded.data,
        mediaType: downloaded.mediaType,
        name: `chat-ai-picture-${ordinal}.${EXTENSIONS[downloaded.mediaType]}`,
      })
      const suffix = Math.min(payload.data.length, count) > 1 ? ` (${ordinal}/${Math.min(payload.data.length, count)})` : ''
      images.push({ attachment, title: truncateTitle(`${title}${suffix}`, 120) })
    } catch (error) {
      if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : error
      if (error instanceof PicturesError) throw error
      lastFailure = errorMessage(error)
    }
  }
  if (images.length === 0) {
    const detail = sanitizeCommandOutput(lastFailure, 200)
    throw new PicturesError(`AI image generation failed: no generated image could be stored${detail ? ` (${detail})` : ''}.`, ERROR_CODES.GENERATION_FAILED)
  }
  return {
    provider: 'openai-compatible',
    images,
    model: settings.model,
  }
}
