import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import vm from 'node:vm'
import { TOOL_NAME } from '../lib/tool.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = relative => readFileSync(path.join(root, relative), 'utf8')
const pkg = JSON.parse(read('package.json'))
const assertClaim = (actual, id, role) => {
  assert.equal(actual && actual.id, id)
  assert.equal(actual && actual.role, role)
  assert.equal(actual && actual.exclusive, true)
}

function loadClient() {
  const source = read('client.js')
  const sandbox = { window: { __ModuleLoader__: { load(definition) { sandbox.definition = definition } } } }
  vm.runInNewContext(source, sandbox, { filename: 'client.js' })
  return { source, definition: sandbox.definition }
}

test('manifest is a complete, self-contained DSH client bundle', () => {
  assert.equal(pkg.name, 'dsh-chat-pictures')
  assert.equal(pkg.type, 'module')
  assert.equal(pkg.main, 'bundle-anchor.js')
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml')
  assert.equal(pkg.dsh.client.platform, 'web')
  assert.equal(pkg.dsh.client.immediately, true)
  assert.ok(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-locale'))
  assert.ok(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-tool'))
  assert.match(pkg.engines.dsh, /^\^0\.3\.0-rc\.3$/u)
  assert.match(pkg.engines.node, /^>=22$/u)
  assert.equal(pkg.scripts.test, 'node test/index.js')
  for (const relative of ['bundle-anchor.js', 'chat-plugin.js', 'client.js', 'cordis.patch.yml', 'icon.svg', 'README.md', 'LICENSE', 'lib/tool.js', 'lib/generate-openai.js', 'locale/zh.json', 'locale/en.json', 'test/index.js']) {
    assert.equal(existsSync(path.join(root, relative)), true, relative)
  }
  for (const entry of pkg.files) {
    if (entry.includes('*')) continue
    assert.equal(existsSync(path.join(root, entry)), true, `files entry ${entry}`)
  }
  for (const entry of ['bundle-anchor.js', 'chat-plugin.js', 'client.js', 'lib', 'cordis.patch.yml', 'locale/*.json', 'icon.svg', 'README.md', 'LICENSE']) {
    assert.ok(pkg.files.includes(entry), `files must include ${entry}`)
  }
  const exports = pkg.exports
  assert.equal(exports['.'], './bundle-anchor.js')
  assert.equal(exports['./chat'], './chat-plugin.js')
  assert.equal(exports['./client'], './client.js')
  assert.equal(exports['./icon'], './icon.svg')
  assert.equal(exports['./locale/*.json'], './locale/*.json')
  assert.ok(existsSync(path.join(root, pkg.icon)))
})

test('icon is a small original SVG drawing without active or embedded content', () => {
  const svg = read('icon.svg')
  assert.ok(statSync(path.join(root, 'icon.svg')).size <= 256 * 1024)
  assert.match(svg, /^<svg[^>]*width="36"[^>]*height="36"[^>]*viewBox="0 0 36 36"/u)
  assert.doesNotMatch(svg, /<script|<foreignObject|<image|<style|\son\w+\s*=|javascript:/iu)
  assert.match(svg, /id="chatPicturesSky"/u)
  assert.match(svg, /id="chatPicturesClip"/u)
  assert.match(svg, /clip-path="url\(#chatPicturesClip\)"/u)
})

test('both locale metadata files describe the real feature and omit an image detail document', () => {
  const zh = JSON.parse(read('locale/zh.json'))
  const en = JSON.parse(read('locale/en.json'))
  for (const [locale, data] of [['zh', zh], ['en', en]]) {
    assert.equal(typeof data.meta.title, 'string', locale)
    assert.ok(data.meta.title.length > 1, locale)
    assert.equal(typeof data.meta.description, 'string', locale)
    assert.ok(data.meta.description.length > 80, locale)
    assert.equal('detail' in data.meta, false, locale)
  }
  assert.match(zh.meta.title, /聊天配图/u)
  assert.match(zh.meta.description, /仅在内置 Chat/u)
  assert.match(zh.meta.description, /Bing/u)
  assert.match(zh.meta.description, /API|百炼/u)
  assert.match(en.meta.title, /Chat pictures/u)
  assert.match(en.meta.description, /built-in Chat mode only/u)
  assert.match(en.meta.description, /Baidu web image search/u)
  assert.match(en.meta.description, /Bing as automatic fallback/u)
  assert.match(en.meta.description, /OpenAI-compatible Images API/u)
})

test('patch targets only preset-chat, keeps the original Chat plugins, and enables the cost-capped tool', () => {
  const patch = read('cordis.patch.yml')
  const topLevel = patch.split('\n').filter(line => /^- id:/u.test(line))
  assert.deepEqual(topLevel, ['- id: preset-chat'])
  for (const original of [
    '- id: persona', '- id: optional-working-directory-context', '- id: latest-reminder',
    '- id: tool-registry-native', '- id: tool-web', '- id: compaction', '- id: compaction-basic', '- id: command-compact',
  ]) {
    assert.ok(patch.includes(`      ${original}`) || patch.includes(`          ${original}`), original)
  }
  assert.match(patch, /allow: \[web_search, web_fetch, show_pictures\]/u)
  assert.match(patch, /^- insert:\n\s+- id: chat-pictures-anchor\n\s+name: dsh-chat-pictures$/mu)
  assert.match(patch, /- id: chat-pictures\n\s+name: dsh-chat-pictures\/chat/u)
  assert.match(patch, /provider: openai-compatible/u)
  assert.match(patch, /enabled: true/u)
  assert.match(patch, /maxImagesPerTurn: 4/u)
  assert.doesNotMatch(patch, /proactively|preset-standard|preset-ptc|preset-minimal|preset-cordis/u)
})

test('Host entrypoints are split cleanly: inert bundle anchor vs chat-scoped tool registration', async () => {
  const anchor = await import('../bundle-anchor.js')
  assert.equal(anchor.name, 'chat-pictures-anchor')
  assert.equal(anchor.apply(), undefined)
  const preset = await import('../chat-plugin.js')
  assert.equal(preset.name, 'chat-pictures')
  assert.deepEqual(preset.inject, ['tools', 'attachments', 'agents'])
  assert.equal(typeof preset.apply, 'function')
  assert.doesNotMatch(read('bundle-anchor.js'), /registerPictures|ctx\.tools|attachments/u)
})

test('client module registers only the show_pictures tool view and its bilingual dictionary', () => {
  const { source, definition } = loadClient()
  assert.equal(definition.id, pkg.name)
  assert.equal(typeof definition.factory, 'function')
  const fakeReact = {
    createElement: () => null, Fragment: 'Fragment',
    useCallback: fn => fn, useEffect: () => {}, useMemo: fn => fn(),
    useRef: () => ({ current: null }), useState: value => [typeof value === 'function' ? value() : value, () => {}],
  }
  const fakeReactDOM = { createPortal: (...args) => args }
  const plugin = definition.factory(name => name === 'react' ? fakeReact : fakeReactDOM)
  assert.deepEqual(Array.from(plugin.inject), ['slots', 'locale', 'uiConversation'])
  const effects = []
  const dictionaries = {}
  const registrations = []
  let capturedNodeDefinition = null
  let injectedOwner = null
  const ctx = {
    effect(fn, label) { const dispose = fn(); effects.push({ label, dispose }); return dispose },
    locale: { register(ns, dicts) { dictionaries.ns = ns; dictionaries.dicts = dicts; return () => {} } },
    uiConversation: { events: { register(value) { capturedNodeDefinition = value; return () => {} } } },
    slots: {
      inject(owner, callback) { injectedOwner = owner; return callback() },
      register(options, component) { registrations.push({ options, component }); return () => {} },
    },
  }
  plugin.apply(ctx)
  assert.equal(injectedOwner, 'tool.call.toolview')
  assert.equal(registrations.length, 2)
  const toolRegistration = registrations.find(entry => entry.options.name === 'tool.call.toolview')
  const nodeRegistration = registrations.find(entry => entry.options.name === 'conversation.chat.node')
  assert.equal(toolRegistration.options.key, TOOL_NAME)
  assert.equal(toolRegistration.options.key, 'show_pictures')
  assert.equal(toolRegistration.options.locale, 'chatPictures')
  assert.equal(nodeRegistration.options.key, 'chat-picture')
  assert.equal(nodeRegistration.options.locale, 'chatPictures')
  assert.equal(typeof toolRegistration.component, 'function')
  assert.equal(typeof nodeRegistration.component, 'function')
  assert.equal(capturedNodeDefinition.kind, 'chat-picture')
  assert.equal(capturedNodeDefinition.target, 'chat')
  assert.equal(dictionaries.ns, 'chatPictures')
  assert.deepEqual(Object.keys(dictionaries.dicts).sort(), ['en', 'zh'])
  const zhKeys = Object.keys(dictionaries.dicts.zh).sort()
  const enKeys = Object.keys(dictionaries.dicts.en).sort()
  assert.deepEqual(zhKeys, enKeys)
  assert.ok(zhKeys.length > 25)
  for (const key of zhKeys) {
    assert.ok(dictionaries.dicts.zh[key].length > 0, key)
    assert.ok(dictionaries.dicts.en[key].length > 0, key)
  }
  // Every statically referenced t('key') plus the dynamic notices is translated.
  const used = new Set([...source.matchAll(/\bt\('([^']+)'/gu)].map(match => match[1]))
  for (const key of ['notice.search-fallback', 'notice.generation-fallback', 'notice.budget-trimmed']) used.add(key)
  for (const key of used) {
    if (key.startsWith('`')) continue
    assert.ok(zhKeys.includes(key), `zh dictionary must include ${key}`)
    assert.ok(enKeys.includes(key), `en dictionary must include ${key}`)
  }
})

test('chat-picture node definition claims only show_pictures and stays outside process folding', () => {
  const { definition } = loadClient()
  const fakeReact = {
    createElement: () => null, Fragment: 'Fragment',
    useCallback: fn => fn, useEffect: () => {}, useMemo: fn => fn(),
    useRef: () => ({ current: null }), useState: value => [typeof value === 'function' ? value() : value, () => {}],
  }
  const plugin = definition.factory(name => name === 'react' ? fakeReact : { createPortal: (...args) => args })
  const dictionaries = {}
  let nodeDefinition = null
  plugin.apply({
    effect(fn) { fn(); return () => {} },
    locale: { register(ns, dicts) { dictionaries[ns] = dicts; return () => {} } },
    uiConversation: { events: { register(value) { nodeDefinition = value; return () => {} } } },
    slots: { inject(_owner, callback) { return callback() }, register() { return () => {} } },
  })
  assert.equal(nodeDefinition.kind, 'chat-picture')
  assert.equal(nodeDefinition.target, 'chat')
  const startEvent = (seq, extra = {}) => ({ type: 'tool/call', seq, time: 1000 + seq, surfaceOp: 'append', data: { callId: 'call-1', name: 'show_pictures', arguments: '{"query":"red panda"}', turn: 1, step: 2, ...extra } })
  const resultEvent = (seq, meta, extra = {}) => ({
    type: 'tool/result', seq, time: 1000 + seq, surfaceOp: 'append',
    data: { message: { role: 'tool', source: { callId: 'call-1' }, content: [{ type: 'text', text: 'shown' }], isError: false }, meta, ...extra },
  })
  const pictureMeta = { source: 'search', provider: 'bing-images', title: '红熊猫', query: 'red panda', images: [{ attachment: { attachmentId: 'a1', mediaType: 'image/png', bytes: 1, width: 10, height: 10 }, title: '红熊猫' }] }

  // Other tools never get claimed, even on live chunks or results.
  assert.equal(nodeDefinition.match({ type: 'tool/call', seq: 1, time: 1, data: { callId: 'other-1', name: 'web_search', arguments: '{}' } }), null)
  assert.equal(nodeDefinition.match({ type: 'tool/result', seq: 2, time: 2, surfaceOp: 'append', data: { message: { source: { callId: 'other-1' }, content: [], isError: false } } }), null)
  assert.equal(nodeDefinition.match({ type: 'assistant/live-chunk', seq: 3, time: 3, data: { chunk: { type: 'tool-call-delta', id: 'other-2', name: 'web_search', argumentsDelta: '{}' } } }), null)

  // Streaming preparation: claim the named delta and every later anonymous delta for the same call id.
  const firstDelta = { type: 'assistant/live-chunk', seq: 10, time: 10, data: { chunk: { type: 'tool-call-delta', id: 'call-1', name: 'show_pictures', argumentsDelta: '{"query":"red' } } }
  assertClaim(nodeDefinition.match(firstDelta), 'call-1', 'start')
  const preparing = nodeDefinition.start(undefined, { event: firstDelta, location: { kind: 'step' } })
  assert.equal(preparing.phase, 'preparing')
  assert.equal(preparing.argsRaw, '{"query":"red')
  const secondDelta = { type: 'assistant/live-chunk', seq: 11, time: 11, data: { chunk: { type: 'tool-call-delta', id: 'call-1', argumentsDelta: ' panda"}' } } }
  assertClaim(nodeDefinition.match(secondDelta), 'call-1', 'start')
  const preparing2 = nodeDefinition.update({ state: preparing }, { event: secondDelta })
  assert.equal(preparing2.argsRaw, '{"query":"red panda"}')
  assert.equal(preparing2.name, 'show_pictures')

  // Tool start and settled result update the same context and project to a turn-level node.
  const call = startEvent(20)
  assertClaim(nodeDefinition.match(call), 'call-1', 'start')
  const started = nodeDefinition.start(undefined, { event: call, location: { kind: 'step', step: { status: 'open' }, turn: { status: 'open', turn: 1 } } })
  assert.equal(started.phase, 'start')
  assert.equal(started.argsRaw, '{"query":"red panda"}')
  const result = resultEvent(30, pictureMeta)
  assertClaim(nodeDefinition.match(result), 'call-1', 'update')
  const settled = nodeDefinition.update({ state: started }, { event: result })
  assert.equal(settled.phase, 'result')
  assert.equal(settled.isError, false)
  assert.equal(settled.meta, pictureMeta)
  assert.equal(settled.argsRaw, '{"query":"red panda"}')
  const node = nodeDefinition.buildViewNode({
    key: 'ctx-key', id: 'call-1', state: settled,
    start: { event: call, location: { kind: 'step', step: { status: 'open' }, turn: { status: 'open', turn: 1 } } },
    matches: [{ event: call }, { event: result }],
  })
  assert.equal(node.kind, 'chat-picture')
  assert.equal(node.target, 'chat')
  assert.equal(node.groupTree, 'turn')
  assert.equal(node.anchorSeq, 20)
  assert.equal(node.data.phase, 'result')
  assert.equal(node.data.meta, pictureMeta)
  assert.equal('root' in node.data, false)

  // A history window starting at a durable result identifies the plugin from its presentation metadata.
  const historyOnly = { ...resultEvent(40, pictureMeta), data: { ...resultEvent(40, pictureMeta).data, message: { ...resultEvent(40, pictureMeta).data.message, source: { callId: 'history-1' } } } }
  const match = nodeDefinition.match(historyOnly)
  assertClaim(match, 'history-1', 'start')
  const historyState = nodeDefinition.start(undefined, { event: historyOnly })
  assert.equal(historyState.phase, 'result')
  assert.equal(historyState.meta, pictureMeta)

  // A half-finished call in a closed Step is not left shimmering forever.
  const interrupted = nodeDefinition.buildViewNode({
    key: 'ctx-key', id: 'call-1', state: started,
    start: { event: call, location: { kind: 'step', step: { status: 'closed' }, turn: { status: 'open', turn: 1 } } },
    matches: [{ event: call }],
  })
  assert.equal(interrupted.data.phase, 'result')
  assert.equal(interrupted.data.isError, true)
  assert.equal(interrupted.data.error.code, 'interrupted')
})

test('successful client UI is an editorial inline figure, not the old bordered tool card', () => {
  const { source } = loadClient()
  assert.match(source, /className: 'dshp-inline'/u)
  assert.match(source, /className: 'dshp-frame'/u)
  assert.match(source, /className: 'dshp-scrim'/u)
  assert.match(source, /className: 'dshp-credit'/u)
  assert.match(source, /'aria-label': meta\.title/u)
  assert.doesNotMatch(source, /dshp-card|dshp-header|dshp-count|dshp-gallery|dshp-footer|dshp-badge-icon/u)
  assert.match(source, /ReactDOM\.createPortal\(/u)
  assert.match(source, /event\.key === 'Escape'/u)
  assert.match(source, /opener\.focus/u)
  // The renderer reads durable presentation metadata and authorized image refs only.
  assert.match(source, /parseMeta\(block\.meta\)/u)
  assert.match(source, /loadImage\(attachment\)/u)
  // No hard-coded UI colors: only theme tokens plus transparent/currentColor.
  const css = source.slice(source.indexOf('const CSS = `'), source.indexOf('\n    function interpolate'))
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/u)
  assert.ok(css.includes('--dsw-alias-bg-layer-1'))
  assert.ok(css.includes('prefers-reduced-motion'))
})
