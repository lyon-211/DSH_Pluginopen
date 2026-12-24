/** Normalized configuration for the chat-scoped picture tool. */

const DEFAULT_CONFIG = Object.freeze({
  maxImages: 4,
  search: Object.freeze({
    provider: 'auto',
    endpoint: 'https://cn.bing.com/images/search',
    baiduEndpoint: 'https://image.baidu.com/search/acjson',
    market: 'zh-CN',
    timeoutMs: 15000,
    maxBytes: 8 * 1024 * 1024,
    minWidth: 320,
    minHeight: 200,
    maxRedirects: 4,
    maxAttempts: 10,
  }),
  generation: Object.freeze({
    // The shipped Chat preset row opts in explicitly. Keeping the code default
    // off means a copied row never spends generation credits silently.
    enabled: false,
    provider: 'openai-compatible',
    timeoutMs: 180000,
    maxImagesPerTurn: 4,
    openai: Object.freeze({
      baseUrl: 'https://api.openai.com/v1',
      endpoint: '/images/generations',
      model: 'gpt-image-1',
      apiKeyEnv: 'OPENAI_API_KEY',
      sizes: Object.freeze({ landscape: '1536x1024', square: '1024x1024', portrait: '1024x1536' }),
      quality: '',
      responseFormat: '',
    }),
    bailianCli: Object.freeze({
      command: 'bl',
      model: '',
      watermark: true,
    }),
  }),
})

/** Error raised before activation when a supplied row config is invalid. */
export class ConfigError extends Error {
  constructor(message) {
    super(`dsh-chat-pictures config: ${message}`)
    this.name = 'ConfigError'
  }
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function integer(value, fallback, path, min, max) {
  if (value === undefined) return fallback
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new ConfigError(`${path} must be an integer from ${min} to ${max}`)
  }
  return value
}

function boolean(value, fallback, path) {
  if (value === undefined) return fallback
  if (typeof value !== 'boolean') throw new ConfigError(`${path} must be true or false`)
  return value
}

function text(value, fallback, path, { allowEmpty = false, max = 200, pattern } = {}) {
  if (value === undefined) return fallback
  if (typeof value !== 'string') throw new ConfigError(`${path} must be a string`)
  const trimmed = value.trim()
  if (!allowEmpty && trimmed.length === 0) throw new ConfigError(`${path} must not be empty`)
  if (trimmed.length > max) throw new ConfigError(`${path} must be at most ${max} characters`)
  if (pattern !== undefined && !pattern.test(trimmed)) throw new ConfigError(`${path} has an invalid format`)
  return trimmed
}

function choice(value, fallback, path, allowed) {
  if (value === undefined) return fallback
  if (typeof value !== 'string' || !allowed.includes(value)) {
    throw new ConfigError(`${path} must be one of ${allowed.join(', ')}`)
  }
  return value
}

function httpsEndpoint(value, fallback, path) {
  const candidate = text(value, fallback, path, { max: 2000 })
  let url
  try {
    url = new URL(candidate)
  } catch {
    throw new ConfigError(`${path} must be a valid HTTPS URL`)
  }
  if (url.protocol !== 'https:') throw new ConfigError(`${path} must use https`)
  if (url.username !== '' || url.password !== '') throw new ConfigError(`${path} must not embed credentials`)
  return url.toString()
}

function loopbackHostname(hostname) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/gu, '')
  return host === 'localhost' || host === '::1' || /^127\.\d+\.\d+\.\d+$/u.test(host)
}

function modelApiBaseUrl(value, fallback, path) {
  const candidate = text(value, fallback, path, { max: 2000 })
  let url
  try {
    url = new URL(candidate)
  } catch {
    throw new ConfigError(`${path} must be a valid URL such as https://api.openai.com/v1`)
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopbackHostname(url.hostname))) {
    throw new ConfigError(`${path} must use https (plain http is allowed only for a loopback gateway)`)
  }
  if (url.username !== '' || url.password !== '') throw new ConfigError(`${path} must not embed credentials`)
  if (url.search !== '' || url.hash !== '') throw new ConfigError(`${path} must not contain a query string or fragment`)
  return url.href.replace(/\/+$/u, '')
}

/**
 * Merge a partial Cordis row config over safe defaults and reject invalid shapes.
 * Unknown keys are ignored so newer or hand-written rows remain forward compatible.
 * @param {unknown} input raw config from the Loader
 * @returns {typeof DEFAULT_CONFIG} fully populated, validated config
 */
export function normalizeConfig(input) {
  if (input !== undefined && input !== null && !isRecord(input)) {
    throw new ConfigError('config must be an object')
  }
  const raw = isRecord(input) ? input : {}
  const search = raw.search === undefined ? {} : raw.search
  const generation = raw.generation === undefined ? {} : raw.generation
  if (!isRecord(search)) throw new ConfigError('search must be an object')
  if (!isRecord(generation)) throw new ConfigError('generation must be an object')
  const openai = generation.openai === undefined ? {} : generation.openai
  const cli = generation.bailianCli === undefined ? {} : generation.bailianCli
  if (!isRecord(openai)) throw new ConfigError('generation.openai must be an object')
  if (!isRecord(cli)) throw new ConfigError('generation.bailianCli must be an object')
  const sizes = openai.sizes === undefined ? {} : openai.sizes
  if (!isRecord(sizes)) throw new ConfigError('generation.openai.sizes must be an object')

  return {
    maxImages: integer(raw.maxImages, DEFAULT_CONFIG.maxImages, 'maxImages', 1, 4),
    search: {
      provider: choice(search.provider, DEFAULT_CONFIG.search.provider, 'search.provider', ['auto', 'baidu', 'bing']),
      endpoint: httpsEndpoint(search.endpoint, DEFAULT_CONFIG.search.endpoint, 'search.endpoint'),
      baiduEndpoint: httpsEndpoint(search.baiduEndpoint, DEFAULT_CONFIG.search.baiduEndpoint, 'search.baiduEndpoint'),
      market: text(search.market, DEFAULT_CONFIG.search.market, 'search.market', { max: 32 }),
      timeoutMs: integer(search.timeoutMs, DEFAULT_CONFIG.search.timeoutMs, 'search.timeoutMs', 1000, 120000),
      maxBytes: integer(search.maxBytes, DEFAULT_CONFIG.search.maxBytes, 'search.maxBytes', 65536, 67108864),
      minWidth: integer(search.minWidth, DEFAULT_CONFIG.search.minWidth, 'search.minWidth', 1, 8192),
      minHeight: integer(search.minHeight, DEFAULT_CONFIG.search.minHeight, 'search.minHeight', 1, 8192),
      maxRedirects: integer(search.maxRedirects, DEFAULT_CONFIG.search.maxRedirects, 'search.maxRedirects', 0, 8),
      maxAttempts: integer(search.maxAttempts, DEFAULT_CONFIG.search.maxAttempts, 'search.maxAttempts', 1, 30),
    },
    generation: {
      enabled: boolean(generation.enabled, DEFAULT_CONFIG.generation.enabled, 'generation.enabled'),
      provider: choice(generation.provider, DEFAULT_CONFIG.generation.provider, 'generation.provider', ['openai-compatible', 'bailian-cli']),
      timeoutMs: integer(generation.timeoutMs, DEFAULT_CONFIG.generation.timeoutMs, 'generation.timeoutMs', 5000, 600000),
      maxImagesPerTurn: integer(generation.maxImagesPerTurn, DEFAULT_CONFIG.generation.maxImagesPerTurn, 'generation.maxImagesPerTurn', 0, 12),
      openai: {
        baseUrl: modelApiBaseUrl(openai.baseUrl, DEFAULT_CONFIG.generation.openai.baseUrl, 'generation.openai.baseUrl'),
        endpoint: text(openai.endpoint, DEFAULT_CONFIG.generation.openai.endpoint, 'generation.openai.endpoint', {
          max: 500,
          pattern: /^\/[^\s?#]*$/u,
        }),
        model: text(openai.model, DEFAULT_CONFIG.generation.openai.model, 'generation.openai.model', { max: 160 }),
        apiKeyEnv: text(openai.apiKeyEnv, DEFAULT_CONFIG.generation.openai.apiKeyEnv, 'generation.openai.apiKeyEnv', {
          max: 120,
          pattern: /^[A-Za-z_][A-Za-z0-9_]*$/u,
        }),
        sizes: {
          landscape: text(sizes.landscape, DEFAULT_CONFIG.generation.openai.sizes.landscape, 'generation.openai.sizes.landscape', { max: 40 }),
          square: text(sizes.square, DEFAULT_CONFIG.generation.openai.sizes.square, 'generation.openai.sizes.square', { max: 40 }),
          portrait: text(sizes.portrait, DEFAULT_CONFIG.generation.openai.sizes.portrait, 'generation.openai.sizes.portrait', { max: 40 }),
        },
        quality: text(openai.quality, DEFAULT_CONFIG.generation.openai.quality, 'generation.openai.quality', { allowEmpty: true, max: 60 }),
        responseFormat: text(openai.responseFormat, DEFAULT_CONFIG.generation.openai.responseFormat, 'generation.openai.responseFormat', { allowEmpty: true, max: 40 }),
      },
      bailianCli: {
        command: text(cli.command, DEFAULT_CONFIG.generation.bailianCli.command, 'generation.bailianCli.command', { max: 500 }),
        model: text(cli.model, DEFAULT_CONFIG.generation.bailianCli.model, 'generation.bailianCli.model', { allowEmpty: true, max: 100 }),
        watermark: boolean(cli.watermark, DEFAULT_CONFIG.generation.bailianCli.watermark, 'generation.bailianCli.watermark'),
      },
    },
  }
}

export { DEFAULT_CONFIG }
