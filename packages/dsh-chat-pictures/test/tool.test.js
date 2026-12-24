import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeConfig } from '../lib/config.js'
import { ERROR_CODES, PicturesError } from '../lib/errors.js'
import { TOOL_NAME, createShowPicturesTool, formatModelFacingText } from '../lib/tool.js'

function ref(id, width = 640, height = 480) {
  return { attachmentId: `att-${id}`, mediaType: 'image/png', bytes: 1000 + id, width, height, name: `chat-${id}.png` }
}

function ctxFor() {
  return {
    attachments: { saveImage: async () => { throw new Error('tests stub the providers instead') } },
    agents: { turnBoundaryOf: session => ({ lastTurn: session.turn }) },
    get: () => undefined,
  }
}

function execFor(id = 'session-1', turn = 7) {
  return { agent: { session: { id, turn } }, signal: new AbortController().signal }
}

function searchOutcome(count = 1) {
  return {
    provider: 'bing-images',
    attempts: 1,
    images: Array.from({ length: count }, (_, i) => ({
      attachment: ref(100 + i),
      title: `Web picture ${i + 1}`,
      pageUrl: `https://example.com/gallery/${i + 1}`,
      domain: 'example.com',
    })),
  }
}

function genOutcome(count = 1, extra = {}) {
  return {
    provider: 'openai-compatible',
    model: 'gateway-image-1',
    images: Array.from({ length: count }, (_, i) => ({
      attachment: ref(200 + i, 1024, 1024),
      title: `Generated picture ${i + 1}`,
    })),
    ...extra,
  }
}

function toolWith(configInput, stubs = {}) {
  const config = normalizeConfig(configInput)
  const calls = { search: [], generate: [] }
  const tool = createShowPicturesTool(ctxFor(), config, {
    searchImages: async (input) => {
      calls.search.push(input)
      if (stubs.search) return stubs.search(input, calls.search.length)
      return searchOutcome(input.count)
    },
    generateImages: async (input) => {
      calls.generate.push(input)
      if (stubs.generate) return stubs.generate(input, calls.generate.length)
      return genOutcome(input.count)
    },
  })
  return { tool, calls, config }
}

const ENABLED = { maxImages: 4, generation: { enabled: true, provider: 'openai-compatible', maxImagesPerTurn: 4 } }

test('tool definition is a chat-scoped, concurrency-safe native tool with a text-only renderer', () => {
  const { tool } = toolWith(ENABLED)
  assert.equal(tool.name, TOOL_NAME)
  assert.equal(tool.name, 'show_pictures')
  assert.equal(tool.host, 'independent')
  assert.equal(tool.isConcurrencySafe(), true)
  assert.ok(tool.timeoutMs >= 60000)
  assert.equal(tool.parameters.type, 'object')
  assert.deepEqual(tool.parameters.required, ['query'])
  assert.deepEqual(tool.parameters.properties.source.enum, ['auto', 'search', 'generate'])
  assert.equal(tool.parameters.additionalProperties, false)
  assert.equal(tool.output.schema.type, 'object')
  assert.deepEqual(tool.output.schema.required, ['source', 'query', 'title', 'provider', 'images'])
  const disabled = toolWith({}).tool
  assert.deepEqual(disabled.parameters.properties.source.enum, ['auto', 'search'])
  assert.match(disabled.description, /AI generation is disabled/u)
  assert.match(tool.description, /free web image search/u)
})

test('auto prefers search for real-world subjects and never calls generation', async () => {
  const { tool, calls } = toolWith(ENABLED)
  const args = { query: '  red panda  ', count: 2, title: '红熊猫' }
  const value = await tool.execute(args, execFor())
  assert.equal(calls.search.length, 1)
  assert.equal(calls.generate.length, 0)
  assert.equal(calls.search[0].query, 'red panda')
  assert.equal(calls.search[0].count, 2)
  assert.equal(value.source, 'search')
  assert.equal(value.title, '红熊猫')
  assert.equal(value.query, 'red panda')
  assert.equal(value.provider, 'bing-images')
  assert.equal(value.images.length, 2)
  assert.equal('noticeCode' in value, false)
  assert.equal('aspect' in value, false)
  assert.equal(value.model, undefined)
  assert.equal(tool.output.presentationMeta(args, value), value)
  const blocks = tool.output.render(args, value)
  assert.equal(blocks.length, 1)
  assert.equal(blocks[0].type, 'text')
  assert.match(blocks[0].text, /Displayed 2 web images inline for "红熊猫" via Bing Images/u)
  assert.match(blocks[0].text, /Web picture 1 — example\.com — https:\/\/example\.com\/gallery\/1/u)
  assert.match(blocks[0].text, /untrusted/u)
  assert.equal(blocks.some(block => block.type === 'image'), false)
})

test('auto chooses generation for creative/medium cues and carries model, aspect, and no notice', async () => {
  const { tool, calls } = toolWith(ENABLED)
  const value = await tool.execute({ query: 'a watercolor castle', aspect: 'portrait', style: 'soft pastel' }, execFor())
  assert.equal(calls.generate.length, 1)
  assert.equal(calls.search.length, 0)
  assert.equal(calls.generate[0].prompt, 'a watercolor castle\nVisual style: soft pastel')
  assert.equal(calls.generate[0].aspect, 'portrait')
  assert.equal(calls.generate[0].count, 1)
  assert.equal(value.source, 'generate')
  assert.equal(value.provider, 'openai-compatible')
  assert.equal(value.model, 'gateway-image-1')
  assert.equal(value.aspect, 'portrait')
  assert.equal(value.noticeCode, undefined)
  const text = formatModelFacingText(value)
  assert.match(text, /Created and displayed 1 AI-generated image inline/u)
  assert.match(text, /OpenAI-compatible Images API \(gateway-image-1\)/u)
  assert.equal(tool.output.render({}, value)[0].type, 'text')
})

test('explicit search is honored even when the query looks creative, and generation-disabled auto stays on search', async () => {
  const { tool, calls } = toolWith(ENABLED)
  await tool.execute({ query: 'watercolor robot', source: 'search' }, execFor())
  assert.equal(calls.search.length, 1)
  assert.equal(calls.generate.length, 0)

  const disabled = toolWith({ generation: { enabled: false } })
  const value = await disabled.tool.execute({ query: 'draw a friendly robot' }, execFor())
  assert.equal(disabled.calls.search.length, 1)
  assert.equal(disabled.calls.generate.length, 0)
  assert.equal(value.source, 'search')
})

test('auto falls back from failed search to generation with a search-fallback notice', async () => {
  const { tool, calls } = toolWith(ENABLED, {
    search: async () => { throw new PicturesError('no usable images', ERROR_CODES.NO_IMAGES) },
  })
  const value = await tool.execute({ query: 'red panda', count: 1 }, execFor())
  assert.equal(calls.search.length, 1)
  assert.equal(calls.generate.length, 1)
  assert.equal(value.source, 'generate')
  assert.equal(value.noticeCode, 'search-fallback')
  assert.match(formatModelFacingText(value), /web image search found nothing suitable, so AI generation was used instead/u)
})

test('auto falls back from unavailable/failed generation to search with a generation-fallback notice', async () => {
  const { tool, calls } = toolWith(ENABLED, {
    generate: async () => { throw new PicturesError('missing key', ERROR_CODES.GENERATION_UNAVAILABLE) },
  })
  const value = await tool.execute({ query: 'draw a robot' }, execFor())
  assert.equal(calls.generate.length, 1)
  assert.equal(calls.search.length, 1)
  assert.equal(value.source, 'search')
  assert.equal(value.noticeCode, 'generation-fallback')
  assert.match(formatModelFacingText(value), /AI generation was unavailable or failed, so the user was shown web images instead/u)
})

test('explicit source choices never silently switch on failure, and disabled generation is actionable', async () => {
  const failingSearch = toolWith(ENABLED, { search: async () => { throw new PicturesError('none', ERROR_CODES.NO_IMAGES) } })
  await assert.rejects(failingSearch.tool.execute({ query: 'cat', source: 'search' }, execFor()), error => error.code === ERROR_CODES.NO_IMAGES)
  assert.equal(failingSearch.calls.generate.length, 0)

  const disabled = toolWith({ generation: { enabled: false } })
  await assert.rejects(
    disabled.tool.execute({ query: 'draw a robot', source: 'generate' }, execFor()),
    error => error.code === ERROR_CODES.GENERATION_UNAVAILABLE && /disabled in this installation/u.test(error.message),
  )
  assert.equal(disabled.calls.generate.length, 0)
  assert.equal(disabled.calls.search.length, 0)

  const failingGen = toolWith(ENABLED, { generate: async () => { throw new PicturesError('bad key', ERROR_CODES.GENERATION_FAILED) } })
  await assert.rejects(failingGen.tool.execute({ query: 'cat', source: 'generate' }, execFor()), error => error.code === ERROR_CODES.GENERATION_FAILED)
  assert.equal(failingGen.calls.search.length, 0)
})

test('when both auto paths fail, both reasons are reported with a stable code', async () => {
  const { tool } = toolWith(ENABLED, {
    search: async () => { throw new PicturesError('search broke', ERROR_CODES.SEARCH_FAILED) },
    generate: async () => { throw new PicturesError('provider broke', ERROR_CODES.GENERATION_FAILED) },
  })
  await assert.rejects(
    tool.execute({ query: 'red panda' }, execFor()),
    error => error.code === ERROR_CODES.GENERATION_FAILED
      && /Web search path: search broke/u.test(error.message)
      && /AI generation path: provider broke/u.test(error.message),
  )
})

test('per-turn generation budget reserves before work, trims the request, and resets on a new turn', async () => {
  const { tool, calls } = toolWith({ maxImages: 3, generation: { enabled: true, maxImagesPerTurn: 2 } })
  const first = await tool.execute({ query: 'draw a cat', source: 'generate', count: 3 }, execFor('s1', 1))
  assert.equal(calls.generate.length, 1)
  assert.equal(calls.generate[0].count, 2)
  assert.equal(first.images.length, 2)
  assert.equal(first.noticeCode, 'budget-trimmed')
  assert.match(formatModelFacingText(first), /fewer AI images were created than requested/u)
  await assert.rejects(
    tool.execute({ query: 'draw a dog', source: 'generate', count: 1 }, execFor('s1', 1)),
    error => error.code === ERROR_CODES.GENERATION_BUDGET,
  )
  assert.equal(calls.generate.length, 1)
  const nextTurn = await tool.execute({ query: 'draw a dog', source: 'generate', count: 1 }, execFor('s1', 2))
  assert.equal(calls.generate.length, 2)
  assert.equal(nextTurn.images.length, 1)
  assert.equal(nextTurn.noticeCode, undefined)
})

test('failed generation releases its reservation and concurrent calls cannot oversell the budget', async () => {
  let failOnce = true
  const { tool, calls } = toolWith({ maxImages: 2, generation: { enabled: true, maxImagesPerTurn: 2 } }, {
    generate: async (input) => {
      await new Promise(resolve => setTimeout(resolve, 5))
      if (failOnce) { failOnce = false; throw new PicturesError('temporary', ERROR_CODES.GENERATION_FAILED) }
      return genOutcome(input.count)
    },
  })
  await assert.rejects(tool.execute({ query: 'draw a cat', source: 'generate', count: 2 }, execFor('s2', 1)), error => error.code === ERROR_CODES.GENERATION_FAILED)
  const retry = await tool.execute({ query: 'draw a cat', source: 'generate', count: 2 }, execFor('s2', 1))
  assert.equal(retry.images.length, 2)
  assert.equal(calls.generate.length, 2)

  const concurrent = toolWith({ maxImages: 2, generation: { enabled: true, maxImagesPerTurn: 3 } }, {
    generate: async (input) => {
      await new Promise(resolve => setTimeout(resolve, 12))
      return genOutcome(input.count)
    },
  })
  const [a, b] = await Promise.all([
    concurrent.tool.execute({ query: 'draw one', source: 'generate', count: 2 }, execFor('s3', 1)),
    concurrent.tool.execute({ query: 'draw two', source: 'generate', count: 2 }, execFor('s3', 1)),
  ])
  assert.deepEqual(concurrent.calls.generate.map(call => call.count).sort((x, y) => x - y), [1, 2])
  assert.equal(a.images.length + b.images.length, 3)
  await assert.rejects(concurrent.tool.execute({ query: 'draw three', source: 'generate', count: 1 }, execFor('s3', 1)), error => error.code === ERROR_CODES.GENERATION_BUDGET)
})

test('invalid arguments and missing agent context are rejected before any external work', async () => {
  const { tool, calls } = toolWith(ENABLED)
  await assert.rejects(tool.execute({ query: 'x', count: 5 }, execFor()), error => error.code === ERROR_CODES.INVALID_ARGS)
  await assert.rejects(tool.execute({ query: '' }, execFor()), error => error.code === ERROR_CODES.INVALID_ARGS)
  await assert.rejects(tool.execute({ query: 'x' }, {}), error => error.code === ERROR_CODES.NEEDS_AGENT)
  assert.equal(calls.search.length + calls.generate.length, 0)
})
