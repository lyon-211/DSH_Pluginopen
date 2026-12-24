import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { normalizeConfig } from '../lib/config.js'
import { ERROR_CODES } from '../lib/errors.js'
import { generateImages } from '../lib/generate.js'
import {
  buildBailianArgs,
  generateWithBailian,
  resolveExecutable,
  sanitizeCommandOutput,
} from '../lib/generate-cli.js'
import {
  buildImagesEndpoint,
  generateWithOpenAI,
  resolveApiKey,
} from '../lib/generate-openai.js'
import { generateWithOpenAI as directOpenAI } from '../lib/generate-openai.js'
import { readImageDimensions } from '../lib/http.js'
import { pngBytes } from './helpers.js'

function fakeSave() {
  let id = 0
  return async (input) => {
    id += 1
    const dims = readImageDimensions(input.data, input.mediaType) ?? { width: 1, height: 1 }
    return { attachmentId: `att-${id}`, mediaType: input.mediaType, bytes: input.data.length, width: dims.width, height: dims.height, name: input.name }
  }
}

const cliConfig = (overrides = {}) => normalizeConfig({
  generation: {
    enabled: true,
    provider: 'bailian-cli',
    bailianCli: { command: 'bl', model: 'qwen-test', watermark: false },
    ...overrides,
  },
})

test('Bailian args use documented flags, omit an unset model, and keep the prompt as one argv value', () => {
  const config = cliConfig()
  const args = buildBailianArgs({ prompt: 'a cat; $(rm -rf /) && echo "x"', count: 1, aspect: 'portrait', outDir: 'C:\\tmp\\out dir', config })
  assert.deepEqual(args.slice(0, 4), ['image', 'generate', '--prompt', 'a cat; $(rm -rf /) && echo "x"'])
  assert.equal(args[args.indexOf('--size') + 1], '3:4')
  assert.equal(args[args.indexOf('--n') + 1], '1')
  assert.equal(args[args.indexOf('--out-dir') + 1], 'C:\\tmp\\out dir')
  assert.equal(args[args.indexOf('--output') + 1], 'json')
  assert.equal(args[args.indexOf('--watermark') + 1], 'false')
  assert.equal(args[args.indexOf('--model') + 1], 'qwen-test')
  assert.equal(args.includes('--concurrent'), false)
  const configNoModel = cliConfig({ bailianCli: { command: 'bl', model: '', watermark: true } })
  const argsNoModel = buildBailianArgs({ prompt: 'cat', count: 2, aspect: 'square', outDir: 'out', config: configNoModel })
  assert.equal(argsNoModel.includes('--model'), false)
  assert.equal(argsNoModel[argsNoModel.indexOf('--watermark') + 1], 'true')
  assert.equal(argsNoModel[argsNoModel.indexOf('--concurrent') + 1], '2')
  assert.equal(argsNoModel[argsNoModel.indexOf('--size') + 1], '1:1')
})

test('command output sanitizer removes ANSI/control bytes and bounds its tail', () => {
  const clean = sanitizeCommandOutput('\u001b[31mNot logged in\u001b[0m\n\nPlease run bl auth login\n' + 'x'.repeat(1000), 120)
  assert.ok(clean.includes('Not logged in'))
  assert.ok(clean.includes('Please run bl auth login'))
  assert.equal(/[\u001b\u0000-\u0008]/u.test(clean), false)
  assert.ok(Array.from(clean).length <= 120)
  assert.equal(sanitizeCommandOutput(undefined), '')
})

test('executable resolver honors PATH/PATHEXT without invoking a shell', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'dsh-chat-pictures-exe-'))
  const name = process.platform === 'win32' ? 'bl-test.exe' : 'bl-test'
  const file = path.join(dir, name)
  try {
    writeFileSync(file, 'not a real executable, only resolution fixture')
    if (process.platform !== 'win32') chmodSync(file, 0o755)
    const env = { PATH: dir, PATHEXT: '.EXE;.CMD;.BAT;.COM' }
    const found = resolveExecutable('bl-test', { env, platform: process.platform })
    assert.equal(found, file)
    assert.equal(resolveExecutable('definitely-missing-command', { env, platform: process.platform }), undefined)
    assert.equal(resolveExecutable('', { env, platform: process.platform }), undefined)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Bailian generation writes to a temp dir, stores only valid images, and always cleans up', async () => {
  let captured
  const save = fakeSave()
  const result = await generateWithBailian({
    prompt: 'a cat in a spacesuit', count: 2, title: 'Space cat', aspect: 'landscape',
    config: cliConfig(), attachments: {},
    deps: {
      resolveExecutable: () => 'C:\\fake\\bl.exe',
      runProcess: async (exe, args, options) => {
        captured = { exe, args, options }
        const outDir = args[args.indexOf('--out-dir') + 1]
        await writeFile(path.join(outDir, 'chat-picture_0.png'), pngBytes(640, 480))
        await writeFile(path.join(outDir, 'chat-picture_1.png'), pngBytes(720, 720))
        await writeFile(path.join(outDir, 'notes.txt'), 'ignored')
        await writeFile(path.join(outDir, 'broken.png'), '<html>not an image</html>')
        return { code: 0, stdout: '{}', stderr: '' }
      },
      saveImage: save,
    },
  })
  assert.equal(captured.exe, 'C:\\fake\\bl.exe')
  assert.equal(captured.args.includes('--prompt'), true)
  assert.equal(captured.options.env.BAILIAN_CALLER_TYPE, 'script')
  assert.equal(captured.options.env.BAILIAN_CALLER_NAME, 'dsh-chat-pictures')
  assert.equal(captured.options.env.NO_COLOR, '1')
  assert.equal(result.provider, 'bailian-cli')
  assert.equal(result.model, 'qwen-test')
  assert.equal(result.images.length, 2)
  assert.equal(result.images[0].attachment.width, 640)
  assert.equal(result.images[1].attachment.width, 720)
  assert.match(result.images[0].title, /Space cat \(1\/2\)/u)
  const outDir = captured.args[captured.args.indexOf('--out-dir') + 1]
  assert.equal(existsSync(outDir), false)
})

test('Bailian failures are bounded, actionable, and never leak escape sequences', async () => {
  await assert.rejects(
    generateWithBailian({
      prompt: 'cat', count: 1, title: 'cat', aspect: 'landscape', config: cliConfig(), attachments: {},
      deps: { resolveExecutable: () => 'C:\\fake\\bl.exe', runProcess: async () => ({ code: 2, stdout: '', stderr: '\u001b[31mNot logged in\u001b[0m' }) },
    }),
    error => error.code === ERROR_CODES.GENERATION_FAILED && /Not logged in/.test(error.message) && !/\u001b/u.test(error.message),
  )
  await assert.rejects(
    generateWithBailian({
      prompt: 'cat', count: 1, title: 'cat', aspect: 'landscape', config: cliConfig(), attachments: {},
      deps: { resolveExecutable: () => 'C:\\fake\\bl.exe', runProcess: async () => ({ code: 0, stdout: '{}', stderr: '' }) },
    }),
    error => error.code === ERROR_CODES.GENERATION_FAILED && /wrote no image files/.test(error.message),
  )
  await assert.rejects(
    generateWithBailian({
      prompt: 'cat', count: 1, title: 'cat', aspect: 'landscape', config: cliConfig(), attachments: {},
      deps: { resolveExecutable: () => undefined },
    }),
    error => error.code === ERROR_CODES.GENERATION_UNAVAILABLE,
  )
  await assert.rejects(
    generateWithBailian({
      prompt: 'cat', count: 1, title: 'cat', aspect: 'landscape', config: cliConfig(), attachments: {},
      deps: { resolveExecutable: () => 'C:\\fake\\bl.cmd' },
    }),
    error => error.code === ERROR_CODES.GENERATION_UNAVAILABLE && /shell shim/.test(error.message),
  )
})

async function startServer(handler) {
  const server = createServer(handler)
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  return {
    port,
    url: `http://127.0.0.1:${port}/v1`,
    close: () => new Promise(resolve => server.close(resolve)),
  }
}

async function requestBody(req) {
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  return Buffer.concat(chunks).toString('utf8')
}

const openAIConfig = (baseUrl, extra = {}) => normalizeConfig({
  generation: {
    enabled: true,
    provider: 'openai-compatible',
    openai: { baseUrl, model: 'gateway-image-1', ...extra },
  },
})

test('Images API endpoint preserves the /v1 path prefix', () => {
  assert.equal(buildImagesEndpoint('https://gateway.example/v1', '/images/generations'), 'https://gateway.example/v1/images/generations')
  assert.equal(buildImagesEndpoint('https://gateway.example/v1/', 'images/generations'), 'https://gateway.example/v1/images/generations')
  assert.equal(buildImagesEndpoint('http://127.0.0.1:23333/v1', '/images/generations'), 'http://127.0.0.1:23333/v1/images/generations')
})

test('API key resolution prefers the DSH credential store and falls back to the Host environment', async () => {
  assert.equal(await resolveApiKey({ get: name => name === 'credentials' ? { resolve: async () => ({ value: 'from-store' }) } : undefined }, 'OPENAI_API_KEY', {}, { OPENAI_API_KEY: 'from-env' }), 'from-store')
  assert.equal(await resolveApiKey({ get: () => undefined }, 'OPENAI_API_KEY', {}, { OPENAI_API_KEY: 'from-env' }), 'from-env')
  assert.equal(await resolveApiKey({}, 'OPENAI_API_KEY', {}, {}), undefined)
  assert.equal(await resolveApiKey({}, 'OPENAI_API_KEY', { resolveApiKey: async name => name === 'OPENAI_API_KEY' ? ' injected ' : undefined }, { OPENAI_API_KEY: 'from-env' }), 'injected')
})

test('OpenAI-compatible provider posts the documented body and persists b64_json images', async () => {
  let captured
  let auth
  let pathSeen
  const server = await startServer(async (req, res) => {
    pathSeen = req.url
    auth = req.headers.authorization
    captured = JSON.parse(await requestBody(req))
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ data: [{ b64_json: pngBytes(640, 480).toString('base64') }] }))
  })
  try {
    const config = configWithOpenAI(server.url, { quality: 'high', responseFormat: 'b64_json' })
    const result = await generateWithOpenAI({
      prompt: 'a red panda reading a book', count: 1, title: 'Red panda reader', aspect: 'landscape',
      config, attachments: { imageLimits: { maxImageBytes: 4_000_000 } },
      deps: { resolveApiKey: async () => 'test-key', saveImage: fakeSave() },
    })
    assert.equal(pathSeen, '/v1/images/generations')
    assert.equal(auth, 'Bearer test-key')
    assert.deepEqual(captured, {
      model: 'gateway-image-1',
      prompt: 'a red panda reading a book',
      n: 1,
      size: '1536x1024',
      quality: 'high',
      response_format: 'b64_json',
    })
    assert.equal(result.provider, 'openai-compatible')
    assert.equal(result.model, 'gateway-image-1')
    assert.equal(result.images.length, 1)
    assert.equal(result.images[0].attachment.width, 640)
    assert.equal(result.images[0].attachment.height, 480)
    assert.equal(result.images[0].attachment.name, 'chat-ai-picture-1.png')
    assert.equal(result.images[0].title, 'Red panda reader')
  } finally {
    await server.close()
  }
})

test('OpenAI-compatible provider supports url responses, including relative loopback URLs', async () => {
  let portRef
  const server = await startServer(async (req, res) => {
    if (req.method === 'POST' && req.url === '/v1/images/generations') {
      await requestBody(req)
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ data: [{ url: '/generated/one.png' }, { url: `http://127.0.0.1:${portRef}/generated/two.png` }] }))
      return
    }
    if (req.method === 'GET' && req.url === '/generated/one.png') {
      res.writeHead(200, { 'content-type': 'image/png' })
      res.end(pngBytes(1280, 720))
      return
    }
    if (req.method === 'GET' && req.url === '/generated/two.png') {
      res.writeHead(200, { 'content-type': 'image/png' })
      res.end(pngBytes(720, 960))
      return
    }
    res.writeHead(404); res.end('not found')
  })
  portRef = server.port
  try {
    const config = configWithOpenAI(server.url)
    const result = await generateWithOpenAI({
      prompt: 'two ideas', count: 2, title: 'Ideas', aspect: 'square', config, attachments: {},
      deps: { resolveApiKey: async () => 'key', saveImage: fakeSave() },
    })
    assert.equal(result.images.length, 2)
    assert.equal(result.images[0].attachment.width, 1280)
    assert.equal(result.images[0].attachment.height, 720)
    assert.equal(result.images[1].attachment.width, 720)
    assert.equal(result.images[1].attachment.height, 960)
    assert.equal(result.images[0].title, 'Ideas (1/2)')
    assert.equal(result.images[1].title, 'Ideas (2/2)')
  } finally {
    await server.close()
  }
})

test('OpenAI-compatible provider reports missing credentials, provider errors, and invalid payloads clearly', async () => {
  const config = openAIConfig('http://127.0.0.1:9/v1')
  await assert.rejects(
    generateWithOpenAI({ prompt: 'cat', count: 1, title: 'cat', aspect: 'landscape', config, attachments: {}, deps: { resolveApiKey: async () => undefined, saveImage: fakeSave() } }),
    error => error.code === ERROR_CODES.GENERATION_UNAVAILABLE && /OPENAI_API_KEY/.test(error.message),
  )

  let mode = 'http-error'
  const server = await startServer(async (req, res) => {
    await requestBody(req)
    if (mode === 'http-error') {
      res.writeHead(500, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: { message: 'model not found' } }))
    } else if (mode === 'not-json') {
      res.writeHead(200, { 'content-type': 'application/json' }); res.end('not json')
    } else if (mode === 'bad-image') {
      res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ data: [{ b64_json: Buffer.from('hello').toString('base64') }] }))
    } else {
      res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: { message: 'top-level error' } }))
    }
  })
  try {
    const live = configWithOpenAI(server.url)
    const baseInput = { prompt: 'cat', count: 1, title: 'cat', aspect: 'landscape', config: live, attachments: {}, deps: { resolveApiKey: async () => 'key', saveImage: fakeSave() } }
    await assert.rejects(generateWithOpenAI(baseInput), error => error.code === ERROR_CODES.GENERATION_FAILED && /HTTP 500/.test(error.message) && /model not found/.test(error.message))
    mode = 'not-json'
    await assert.rejects(generateWithOpenAI(baseInput), error => error.code === ERROR_CODES.GENERATION_FAILED && /invalid JSON/.test(error.message))
    mode = 'bad-image'
    await assert.rejects(generateWithOpenAI(baseInput), error => error.code === ERROR_CODES.GENERATION_FAILED && /no generated image could be stored/.test(error.message))
    mode = 'top-level'
    await assert.rejects(generateWithOpenAI(baseInput), error => error.code === ERROR_CODES.GENERATION_FAILED && /top-level error/.test(error.message))
  } finally {
    await server.close()
  }
})

test('provider dispatcher uses the OpenAI-compatible HTTP path by default and never needs a CLI', async () => {
  assert.equal(typeof generateImages, 'function')
  assert.equal(directOpenAI, generateWithOpenAI)
  const server = await startServer(async (req, res) => {
    await requestBody(req)
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ data: [{ b64_json: pngBytes(512, 512).toString('base64') }] }))
  })
  try {
    const result = await generateImages({
      prompt: 'direct api only', count: 1, title: 'Direct', aspect: 'square',
      config: configWithOpenAI(server.url), attachments: {}, ctx: { get: () => undefined },
      deps: { resolveApiKey: async () => 'key', saveImage: fakeSave() },
    })
    assert.equal(result.provider, 'openai-compatible')
  } finally {
    await server.close()
  }
})

function configWithOpenAI(baseUrl, extra = {}) {
  return normalizeConfig({
    generation: {
      enabled: true,
      provider: 'openai-compatible',
      openai: { baseUrl, model: 'gateway-image-1', ...extra },
    },
  })
}
