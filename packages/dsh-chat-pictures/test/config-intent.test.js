import test from 'node:test'
import assert from 'node:assert/strict'
import { ConfigError, DEFAULT_CONFIG, normalizeConfig } from '../lib/config.js'
import {
  ASPECT_RATIOS,
  buildGenerationPrompt,
  decideSource,
  parseArguments,
  truncateTitle,
  wantsGeneratedVisual,
} from '../lib/intent.js'
import { ERROR_CODES } from '../lib/errors.js'

test('config: safe defaults keep paid generation off', () => {
  const config = normalizeConfig(undefined)
  assert.equal(config.maxImages, 4)
  assert.equal(config.generation.enabled, false)
  assert.equal(config.generation.provider, 'openai-compatible')
  assert.equal(config.generation.maxImagesPerTurn, 4)
  assert.deepEqual(config.generation.openai, {
    baseUrl: 'https://api.openai.com/v1',
    endpoint: '/images/generations',
    model: 'gpt-image-1',
    apiKeyEnv: 'OPENAI_API_KEY',
    sizes: { landscape: '1536x1024', square: '1024x1024', portrait: '1024x1536' },
    quality: '',
    responseFormat: '',
  })
  assert.deepEqual(config.generation.bailianCli, { command: 'bl', model: '', watermark: true })
  assert.equal(config.search.endpoint, DEFAULT_CONFIG.search.endpoint)
  assert.equal(config.search.provider, 'auto')
  assert.equal(config.search.baiduEndpoint, 'https://image.baidu.com/search/acjson')
  assert.equal(config.search.maxAttempts, 10)
})

test('config: partial overrides merge without mutating defaults', () => {
  const config = normalizeConfig({
    maxImages: 2,
    search: { minWidth: 640, maxAttempts: 3 },
    generation: {
      enabled: true,
      maxImagesPerTurn: 0,
      openai: {
        baseUrl: 'http://127.0.0.1:23333/v1/',
        model: 'my-image-model',
        quality: 'high',
        sizes: { landscape: '1344x768' },
      },
      bailianCli: { command: 'C:\\Tools\\bl.exe', watermark: false },
    },
  })
  assert.equal(config.maxImages, 2)
  assert.equal(config.search.minWidth, 640)
  assert.equal(config.search.minHeight, 200)
  assert.equal(config.search.maxAttempts, 3)
  assert.equal(config.generation.enabled, true)
  assert.equal(config.generation.provider, 'openai-compatible')
  assert.equal(config.generation.openai.baseUrl, 'http://127.0.0.1:23333/v1')
  assert.equal(config.generation.openai.model, 'my-image-model')
  assert.equal(config.generation.openai.quality, 'high')
  assert.equal(config.generation.openai.sizes.landscape, '1344x768')
  assert.equal(config.generation.openai.sizes.square, '1024x1024')
  assert.equal(config.generation.bailianCli.command, 'C:\\Tools\\bl.exe')
  assert.equal(config.generation.bailianCli.watermark, false)
  assert.equal(config.generation.maxImagesPerTurn, 0)
  assert.equal(DEFAULT_CONFIG.generation.enabled, false)
  assert.equal(DEFAULT_CONFIG.search.minWidth, 320)
})

test('config: invalid values fail before activation', () => {
  assert.throws(() => normalizeConfig([]), ConfigError)
  assert.throws(() => normalizeConfig({ maxImages: 9 }), /maxImages must be an integer from 1 to 4/)
  assert.throws(() => normalizeConfig({ maxImages: 1.5 }), ConfigError)
  assert.throws(() => normalizeConfig({ search: { endpoint: 'http://example.com/images' } }), /must use https/)
  assert.throws(() => normalizeConfig({ search: { endpoint: 'not a url' } }), /valid HTTPS URL/)
  assert.throws(() => normalizeConfig({ search: { timeoutMs: 10 } }), /search.timeoutMs/)
  assert.throws(() => normalizeConfig({ search: { maxAttempts: 31 } }), /search.maxAttempts/)
  assert.throws(() => normalizeConfig({ search: { provider: 'duckduckgo' } }), /search.provider/)
  assert.throws(() => normalizeConfig({ search: { baiduEndpoint: 'http://image.baidu.com/x' } }), /must use https/)
  assert.throws(() => normalizeConfig({ generation: { enabled: 'yes' } }), /generation.enabled/)
  assert.throws(() => normalizeConfig({ generation: { provider: 'magic' } }), /generation.provider/)
  assert.throws(() => normalizeConfig({ generation: { maxImagesPerTurn: 13 } }), ConfigError)
  assert.throws(() => normalizeConfig({ generation: { openai: { baseUrl: 'http://api.example.com/v1' } } }), /must use https/)
  assert.throws(() => normalizeConfig({ generation: { openai: { baseUrl: 'https://user:pass@example.com/v1' } } }), /must not embed credentials/)
  assert.throws(() => normalizeConfig({ generation: { openai: { baseUrl: 'ftp://example.com/v1' } } }), ConfigError)
  assert.throws(() => normalizeConfig({ generation: { openai: { apiKeyEnv: 'BAD-NAME' } } }), /apiKeyEnv/)
  assert.throws(() => normalizeConfig({ generation: { openai: { model: '   ' } } }), /openai.model/)
  assert.throws(() => normalizeConfig({ generation: { openai: { endpoint: 'images/generations' } } }), /openai.endpoint/)
  assert.throws(() => normalizeConfig({ generation: { openai: { endpoint: '/images?x=1' } } }), /openai.endpoint/)
  assert.throws(() => normalizeConfig({ generation: { openai: { sizes: { landscape: '' } } } }), /sizes.landscape/)
  assert.throws(() => normalizeConfig({ generation: { openai: { quality: 42 } } }), /openai.quality/)
  assert.throws(() => normalizeConfig({ generation: { bailianCli: { command: '   ' } } }), /bailianCli.command/)
  assert.throws(() => normalizeConfig({ generation: { bailianCli: { model: 42 } } }), /bailianCli.model/)
  assert.throws(() => normalizeConfig({ generation: { bailianCli: { watermark: 'no' } } }), /bailianCli.watermark/)
  assert.throws(() => normalizeConfig({ generation: { openai: 'nope' } }), ConfigError)
  assert.throws(() => normalizeConfig({ generation: { bailianCli: [] } }), ConfigError)
})

test('intent: real-world auto requests prefer free search', () => {
  for (const query of ['red panda', '杭州西湖 冬雪', 'photo of the Eiffel Tower', 'portrait of a golden retriever', '最新款 iPhone 实拍图']) {
    assert.equal(wantsGeneratedVisual(query), false, query)
    assert.equal(decideSource({ requested: 'auto', query, generationEnabled: true }), 'search', query)
  }
})

test('intent: explicit creative/medium cues choose generation when available', () => {
  for (const query of ['画一只穿宇航服的猫', '原创赛博朋克城市海报', 'a watercolor castle', 'draw a friendly robot', 'design a minimal logo for a tea shop', 'imaginary floating islands at sunset']) {
    assert.equal(wantsGeneratedVisual(query), true, query)
    assert.equal(decideSource({ requested: 'auto', query, generationEnabled: true }), 'generate', query)
  }
  assert.equal(wantsGeneratedVisual('red panda', 'oil painting'), true)
  assert.equal(decideSource({ requested: 'auto', query: 'red panda', style: 'oil painting', generationEnabled: true }), 'generate')
})

test('intent: generation-disabled and explicit choices are respected', () => {
  assert.equal(decideSource({ requested: 'auto', query: 'a watercolor castle', generationEnabled: false }), 'search')
  assert.equal(decideSource({ requested: 'search', query: 'draw a robot', generationEnabled: true }), 'search')
  assert.equal(decideSource({ requested: 'generate', query: 'red panda', generationEnabled: false }), 'generate')
  assert.throws(() => decideSource({ requested: 'other', query: 'x', generationEnabled: true }), error => error.code === ERROR_CODES.INVALID_ARGS)
})

test('arguments: defaults, trimming, and title truncation', () => {
  const config = normalizeConfig({ maxImages: 4 })
  assert.deepEqual(parseArguments({ query: '  red   panda  ' }, config), {
    query: 'red panda', source: 'auto', count: 1, aspect: 'landscape', title: 'red panda', style: '',
  })
  const long = '这是一段很长的配图标题'.repeat(8)
  const parsed = parseArguments({ query: 'x', title: long, source: 'generate', count: 3, aspect: 'portrait', style: '  soft   watercolor ' }, config)
  assert.equal(parsed.count, 3)
  assert.equal(parsed.aspect, 'portrait')
  assert.equal(parsed.style, 'soft watercolor')
  assert.ok(parsed.title.endsWith('…'))
  assert.ok(Array.from(parsed.title).length <= 64)
  assert.equal(truncateTitle('🐼'.repeat(80), 10), `${'🐼'.repeat(9)}…`)
  assert.deepEqual(Object.keys(ASPECT_RATIOS), ['landscape', 'square', 'portrait'])
})

test('arguments: invalid shapes report INVALID_ARGS', () => {
  const config = normalizeConfig({ maxImages: 2 })
  const cases = [
    null, [], { query: '   ' }, { query: 7 }, { query: 'x', source: 'other' }, { query: 'x', count: 0 },
    { query: 'x', count: 3 }, { query: 'x', count: 1.5 }, { query: 'x', aspect: 'wide' },
    { query: 'x', title: 5 }, { query: 'x', style: 5 }, { query: 'x'.repeat(601) },
    { query: 'x', style: 's'.repeat(161) },
  ]
  for (const args of cases) {
    assert.throws(() => parseArguments(args, config), error => error.code === ERROR_CODES.INVALID_ARGS, JSON.stringify(args))
  }
})

test('generation prompt keeps the user intent and appends an optional style', () => {
  assert.equal(buildGenerationPrompt('  a cat on Mars  '), 'a cat on Mars')
  assert.equal(buildGenerationPrompt('a cat on Mars', '  soft watercolor '), 'a cat on Mars\nVisual style: soft watercolor')
})
