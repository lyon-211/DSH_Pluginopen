import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeConfig } from '../lib/config.js'
import { ERROR_CODES } from '../lib/errors.js'
import { readImageDimensions } from '../lib/http.js'
import {
  buildBaiduUrl,
  buildBingUrl,
  domainOf,
  extractBaiduCandidates,
  extractBingCandidates,
  passesRelevanceGate,
  parseBaiduPayload,
  rankBaiduCandidates,
  rankBingCandidates,
  searchImages,
  semanticTokens,
} from '../lib/search.js'
import { asPngResponse, pngBytes } from './helpers.js'

function attrJson(record) {
  return JSON.stringify(record).replaceAll('&', '&amp;').replaceAll('"', '&quot;')
}

function resultsHtml(records) {
  return `<html><body>${records.map(record => `<a class="iusc" m="${attrJson(record)}"><div class="imgpt"></div></a>`).join('\n')}</body></html>`
}

function candidate(overrides = {}) {
  return {
    murl: 'https://img.example/a.jpg',
    turl: 'https://thumb.example/a.jpg',
    purl: 'https://site.example/a',
    title: 'A picture',
    snippet: '',
    domain: 'site.example',
    ...overrides,
  }
}

const searchConfig = (extra = {}) => normalizeConfig({ search: { provider: 'bing', minWidth: 320, minHeight: 200, timeoutMs: 1500, maxAttempts: 8, ...extra } })

test('Bing URL carries the query, market, safe-search hint, and configured endpoint', () => {
  const url = new URL(buildBingUrl('红熊猫 照片', normalizeConfig({ search: { market: 'zh-CN' } })))
  assert.equal(url.origin + url.pathname, 'https://cn.bing.com/images/search')
  assert.equal(url.searchParams.get('q'), '红熊猫 照片')
  assert.equal(url.searchParams.get('mkt'), 'zh-CN')
  assert.equal(url.searchParams.get('adlt'), 'strict')
  assert.equal(url.searchParams.get('form'), 'HDRSC3')
})

test('Bing extraction decodes records, cleans untrusted text, upgrades HTTP, and deduplicates by md5', () => {
  const html = resultsHtml([
    {
      murl: 'http://img.one.example/a.jpg?x=1&amp;y=2',
      turl: 'http://ts.example/t1.jpg',
      purl: 'https://site.one/a?x=1&amp;y=2',
      t: 'Red panda &amp; friend',
      desc: 'Cute <b>red panda</b> &amp; bamboo',
      md5: 'same',
    },
    { murl: 'https://img.one.example/duplicate.jpg', md5: 'same', t: 'duplicate' },
    { murl: 'javascript:alert(1)', md5: 'bad1', t: 'bad' },
    { murl: 'ftp://img.example/a.jpg', md5: 'bad2' },
    { murl: 'https://img.one.example/private-credentials.jpg', purl: 'https://user:pass@site.example/a', t: ' <i>Another</i>\u0000title ', md5: 'ok2' },
  ]) + '<a m="not json"></a>' + resultsHtml([{ murl: 'https://img.example/no-md5.jpg', t: 'No md5' }])
  const candidates = extractBingCandidates(html)
  assert.equal(candidates.length, 3)
  assert.equal(candidates[0].murl, 'https://img.one.example/a.jpg?x=1&y=2')
  assert.equal(candidates[0].turl, 'https://ts.example/t1.jpg')
  assert.equal(candidates[0].purl, 'https://site.one/a?x=1&y=2')
  assert.equal(candidates[0].title, 'Red panda & friend')
  assert.equal(candidates[0].snippet, 'Cute red panda & bamboo')
  assert.equal(candidates[0].domain, 'site.one')
  assert.equal(candidates[1].murl, 'https://img.one.example/private-credentials.jpg')
  assert.equal(candidates[1].purl, undefined)
  assert.equal(candidates[1].domain, 'img.one.example')
  assert.equal(candidates[1].title, 'Another title')
  assert.equal(candidates[2].murl, 'https://img.example/no-md5.jpg')
})

test('ranking keeps relevance order but demotes obvious watermarked stock and thumbnail URLs', () => {
  const ranked = rankBingCandidates([
    candidate({ murl: 'https://c8.alamy.example/red-panda.jpg', domain: 'alamy.example', title: 'Red panda stock photo' }),
    candidate({ murl: 'https://nature.example/red-panda-in-forest.jpg', domain: 'nature.example', title: 'Red panda in a forest' }),
    candidate({ murl: 'https://cats.example/wh300/cat.jpg', domain: 'cats.example', title: 'Cat portrait', snippet: 'unrelated' }),
    candidate({ murl: 'https://img.example/_wh300/red-panda.jpg', domain: 'img.example', title: 'Red panda small preview' }),
  ], 'red panda')
  assert.equal(ranked[0].murl, 'https://nature.example/red-panda-in-forest.jpg')
  assert.equal(ranked.at(-1).murl, 'https://c8.alamy.example/red-panda.jpg')
})

test('domainOf normalizes only display hosts and rejects malformed input', () => {
  assert.equal(domainOf('https://www.example.com/a/b?q=1'), 'example.com')
  assert.equal(domainOf('https://sub.example.com:8443/a'), 'sub.example.com')
  assert.equal(domainOf('not a url'), undefined)
  assert.equal(domainOf(undefined), undefined)
})

function pngResponseWithId(id) {
  return asPngResponse(id === 'b' ? 800 : 640, id === 'b' ? 600 : 480)
}

test('search uses usable originals first: failed original A is skipped in favor of original B', async () => {
  const records = [
    { murl: 'https://img.example/a.jpg', turl: 'https://thumb.example/a.jpg', purl: 'https://site-a.example/page', t: 'Red panda A', md5: 'a' },
    { murl: 'https://img.example/b.jpg', turl: 'https://thumb.example/b.jpg', purl: 'https://site-b.example/page', t: 'Red panda B', md5: 'b' },
  ]
  const html = resultsHtml(records)
  const requested = []
  const saved = []
  const fetchImpl = async (url) => {
    requested.push(url)
    if (url.startsWith('https://cn.bing.com/images/search')) return new Response(html, { status: 200, headers: { 'content-type': 'text/html' } })
    if (url === 'https://img.example/a.jpg') return new Response('forbidden', { status: 403 })
    if (url === 'https://img.example/b.jpg') return pngResponseWithId('b')
    if (url.startsWith('https://thumb.example/')) return pngResponseWithId('a')
    return new Response('unexpected', { status: 500 })
  }
  const result = await searchImages({
    query: 'red panda', count: 1, config: searchConfig(),
    attachments: {}, signal: undefined,
    deps: {
      fetchImpl,
      lookup: async () => [{ address: '93.184.216.34', family: 4 }],
      saveImage: async (input) => {
        saved.push(input)
        const dims = readImageDimensions(input.data, input.mediaType)
        return { attachmentId: `att-${saved.length}`, mediaType: input.mediaType, bytes: input.data.length, width: dims.width, height: dims.height, name: input.name }
      },
    },
  })
  assert.equal(result.provider, 'bing-images')
  assert.equal(result.images.length, 1)
  assert.equal(result.images[0].attachment.attachmentId, 'att-1')
  assert.equal(result.images[0].attachment.width, 800)
  assert.equal(result.images[0].title, 'Red panda B')
  assert.equal(result.images[0].domain, 'site-b.example')
  assert.equal(result.images[0].pageUrl, 'https://site-b.example/page')
  assert.equal(result.images[0].fallbackThumbnail, undefined)
  assert.equal(saved[0].name, 'chat-picture-1.png')
  assert.deepEqual(requested.slice(1), ['https://img.example/a.jpg', 'https://img.example/b.jpg'])
  assert.ok(requested.every(url => !url.startsWith('https://thumb.example/')))
})

test('search falls back to Bing-hosted thumbnails only after originals, and keeps attribution', async () => {
  const records = [
    { murl: 'https://img.example/a.jpg', turl: 'https://thumb.example/a.jpg', purl: 'https://site-a.example/page', t: 'Red panda A', md5: 'a' },
    { murl: 'https://img.example/b.jpg', turl: 'https://thumb.example/b.jpg', purl: 'https://site-b.example/page', t: 'Red panda B', md5: 'b' },
    { murl: 'https://img.example/c.jpg', turl: 'https://thumb.example/c.jpg', purl: 'https://site-c.example/page', t: 'Red panda C', md5: 'c' },
  ]
  const requested = []
  const fetchImpl = async (url) => {
    requested.push(url)
    if (url.startsWith('https://cn.bing.com/images/search')) return new Response(resultsHtml(records), { status: 200 })
    if (url === 'https://img.example/b.jpg') return pngResponseWithId('b')
    if (url === 'https://thumb.example/a.jpg') return pngResponseWithId('a')
    return new Response('blocked', { status: 403 })
  }
  let id = 0
  const result = await searchImages({
    query: 'red panda', count: 2, config: searchConfig(),
    attachments: {}, deps: {
      fetchImpl,
      lookup: async () => [{ address: '93.184.216.34', family: 4 }],
      saveImage: async (input) => {
        id += 1
        const dims = readImageDimensions(input.data, input.mediaType)
        return { attachmentId: `att-${id}`, mediaType: input.mediaType, bytes: input.data.length, width: dims.width, height: dims.height, name: input.name }
      },
    },
  })
  assert.equal(result.images.length, 2)
  assert.equal(result.images[0].attachment.width, 800)
  assert.equal(result.images[0].fallbackThumbnail, undefined)
  assert.equal(result.images[1].attachment.width, 640)
  assert.equal(result.images[1].fallbackThumbnail, true)
  assert.equal(result.images[1].pageUrl, 'https://site-a.example/page')
  assert.equal(result.images[1].domain, 'site-a.example')
  assert.equal(result.images[1].title, 'Red panda A')
  const thumbnailIndex = requested.indexOf('https://thumb.example/a.jpg')
  assert.ok(thumbnailIndex > requested.indexOf('https://img.example/a.jpg'))
  assert.ok(thumbnailIndex > requested.indexOf('https://img.example/b.jpg'))
  assert.ok(thumbnailIndex > requested.indexOf('https://img.example/c.jpg'))
  assert.ok(!requested.includes('https://thumb.example/b.jpg'))
})

test('search rejects too-small candidates with NO_IMAGES and wraps page failures as SEARCH_FAILED', async () => {
  const records = [{ murl: 'https://img.example/tiny.png', purl: 'https://site.example/tiny', t: 'Tiny', md5: 'tiny' }]
  const fetchImpl = async (url) => {
    if (url.startsWith('https://cn.bing.com/images/search')) return new Response(resultsHtml(records), { status: 200 })
    if (url === 'https://img.example/tiny.png') return asPngResponse(100, 100)
    return new Response('no', { status: 404 })
  }
  await assert.rejects(
    searchImages({
      query: 'tiny picture', count: 1, config: searchConfig(), attachments: {},
      deps: { fetchImpl, lookup: async () => [{ address: '93.184.216.34', family: 4 }], saveImage: async () => { throw new Error('must not save tiny') } },
    }),
    error => error.code === ERROR_CODES.NO_IMAGES && /100px wide/.test(error.message),
  )
  await assert.rejects(
    searchImages({
      query: 'x', count: 1, config: searchConfig(), attachments: {},
      deps: { fetchImpl: async () => new Response('upstream unavailable', { status: 503 }), saveImage: async () => ({}) },
    }),
    error => error.code === ERROR_CODES.SEARCH_FAILED && /HTTP 503/.test(error.message),
  )
})

test('search stops at maxAttempts and accepts an attachment-refusing candidate only as a skip', async () => {
  const records = [
    { murl: 'https://img.example/refused.jpg', turl: 'https://thumb.example/refused.jpg', t: 'Refused picture', md5: 'one' },
    { murl: 'https://img.example/good.jpg', t: 'Good picture', md5: 'two' },
  ]
  let downloads = 0
  const fetchImpl = async (url) => {
    if (url.startsWith('https://cn.bing.com/images/search')) return new Response(resultsHtml(records), { status: 200 })
    downloads += 1
    return asPngResponse(640, 480)
  }
  await assert.rejects(
    searchImages({
      query: 'picture', count: 1, config: searchConfig({ maxAttempts: 2 }), attachments: {},
      deps: {
        fetchImpl,
        lookup: async () => [{ address: '93.184.216.34', family: 4 }],
        saveImage: async () => { throw new Error('attachment refused') },
      },
    }),
    error => error.code === ERROR_CODES.NO_IMAGES && /attachment refused/.test(error.message),
  )
  assert.equal(downloads, 2)
})

test('Baidu URL requests the JSON image feed with both query fields', () => {
  const url = new URL(buildBaiduUrl('红熊猫 枝头', normalizeConfig()))
  assert.equal(url.origin + url.pathname, 'https://image.baidu.com/search/acjson')
  assert.equal(url.searchParams.get('word'), '红熊猫 枝头')
  assert.equal(url.searchParams.get('queryWord'), '红熊猫 枝头')
  assert.equal(url.searchParams.get('tn'), 'resultjson_com')
  assert.equal(url.searchParams.get('rn'), '30')
})

test('Baidu payload parser tolerates JavaScript-style apostrophe escapes and rejects empty text', () => {
  const payload = parseBaiduPayload('{"data":[{"fromPageTitleEnc":"it\\\'s a panda","hoverTitle":"ok"}]}')
  assert.equal(payload.data[0].fromPageTitleEnc, "it's a panda")
  assert.throws(() => parseBaiduPayload(''), /empty response/)
  assert.throws(() => parseBaiduPayload('not json'), SyntaxError)
})

test('Baidu extraction prefers replaceUrl originals, keeps cached thumbnails as fallback, and normalizes attribution', () => {
  const payload = {
    data: [
      {
        thumbURL: 'https://img1.baidu.com/it/u=1&fm=253&f=JPEG',
        hoverURL: 'https://img1.baidu.com/it/u=1&fm=253&f=JPEG',
        replaceUrl: [{ ObjURL: 'https://origin.example/panda.jpg', FromURL: 'https://www.example.org/panda-story' }],
        fromPageTitleEnc: '<strong>Red</strong> panda on a tree branch',
        fromURLHost: 'www.example.org', width: 1500, height: 1100,
      },
      {
        thumbURL: 'https://img2.baidu.com/it/u=2&fm=253&f=JPEG',
        replaceUrl: [],
        fromPageTitle: 'Only a cached image',
        fromURLHost: 'gallery.example',
        width: 1024, height: 768,
      },
      {
        thumbURL: 'https://img1.baidu.com/it/u=1&fm=253&f=JPEG', hoverURL: 'https://img1.baidu.com/it/u=1&fm=253&f=JPEG',
        fromPageTitle: 'duplicate cached url',
      },
      { fromPageTitle: 'no image at all' },
      {},
      null,
    ],
  }
  const candidates = extractBaiduCandidates(payload)
  assert.equal(candidates.length, 2)
  assert.equal(candidates[0].murl, 'https://origin.example/panda.jpg')
  assert.equal(candidates[0].turl, 'https://img1.baidu.com/it/u=1&fm=253&f=JPEG')
  assert.equal(candidates[0].purl, 'https://www.example.org/panda-story')
  assert.equal(candidates[0].domain, 'example.org')
  assert.equal(candidates[0].title, 'Red panda on a tree branch')
  assert.equal(candidates[0].width, 1500)
  assert.equal(candidates[0].height, 1100)
  assert.equal(candidates[1].murl, 'https://img2.baidu.com/it/u=2&fm=253&f=JPEG')
  assert.equal(candidates[1].turl, undefined)
  assert.equal(candidates[1].domain, 'gallery.example')
  assert.equal(candidates[1].width, 1024)
})

test('Baidu ranking demotes stock previews and keeps query-relevant originals ahead', () => {
  const ranked = rankBaiduCandidates([
    candidate({ murl: 'https://hellorfimg.zcool.cn/large/1.jpg', turl: 'https://img1.baidu.com/it/u=1', domain: 'hellorf.com', title: 'red panda on tree branch', width: 1500, height: 1100 }),
    candidate({ murl: 'https://images.unsplash.com/photo-panda.jpg', domain: 'unsplash.com', title: 'red panda on gray tree trunk', width: 3000, height: 4500 }),
    candidate({ murl: 'https://unrelated.example/red-background.jpg', domain: 'unrelated.example', title: 'solid red texture background', width: 2000, height: 1200 }),
  ], 'red panda tree branch')
  assert.equal(ranked[0].domain, 'unsplash.com')
  assert.ok(ranked.indexOf(ranked.find(item => item.domain === 'hellorf.com')) > ranked.indexOf(ranked.find(item => item.domain === 'unsplash.com')))
})

test('semantic relevance gate rejects dictionary characters and colour charts while keeping real subjects', () => {
  const tokens = semanticTokens('红熊猫 枝头').tokens
  assert.ok(tokens.includes('红熊') && tokens.includes('熊猫') && tokens.includes('枝头'))
  assert.equal(passesRelevanceGate({ title: '红怎么读_红字组词_拼音_笔顺_读音_笔画_繁体字-“红”汉语字典解释' }, '红熊猫 枝头'), false)
  assert.equal(passesRelevanceGate({ title: '99 Shades of Red Color with Names, HEX, RGB, & CMYK • Colors Explained' }, 'red panda tree branch'), false)
  assert.equal(passesRelevanceGate({ title: '-自家oc女装.(？-小米游戏中心' }, '小熊猫在树枝上休息 动物园 实拍'), false)
  assert.equal(passesRelevanceGate({ title: '它不仅是250万年前第四纪冰川遗留的"植物大熊猫"，更是你家里的健康植物' }, '红熊猫 枝头'), false)
  assert.equal(passesRelevanceGate({ title: '红熊猫壁纸' }, '红熊猫 枝头'), true)
  assert.equal(passesRelevanceGate({ title: '小熊猫栖于枝头赏景图片' }, '红熊猫 枝头'), true)
  assert.equal(passesRelevanceGate({ title: '西湖断桥残雪图片｜杭州西湖断桥残雪' }, '杭州西湖 冬雪'), true)
  assert.equal(passesRelevanceGate({ title: 'red panda on gray tree trunk', snippet: '' }, 'red panda on tree branch photo Ailurus fulgens'), true)
  assert.equal(passesRelevanceGate({ title: '小熊猫是山地森林树栖动物，擅长爬树' }, '红熊猫趴在树枝上的照片 小熊猫 高山森林'), true)
  // Pure generic media words impose no semantic requirement.
  assert.equal(passesRelevanceGate({ title: 'anything' }, 'picture photo'), true)
})

test('search provider auto uses Baidu originals first and reports the actual provider', async () => {
  const payload = {
    data: [{
      thumbURL: 'https://img1.baidu.com/it/u=1&fm=253&f=JPEG',
      replaceUrl: [{ ObjURL: 'https://origin.example/panda.jpg', FromURL: 'https://www.unsplash.com/photos/panda' }],
      fromPageTitleEnc: 'Red panda on a tree branch', fromURLHost: 'www.unsplash.com', width: 1500, height: 1100,
    }],
  }
  const requested = []
  const fetchImpl = async (url) => {
    requested.push(url)
    if (url.startsWith('https://image.baidu.com/search/acjson')) return new Response(JSON.stringify(payload), { status: 200, headers: { 'content-type': 'application/json' } })
    if (url === 'https://origin.example/panda.jpg') return asPngResponse(1500, 1100)
    if (url.startsWith('https://img1.baidu.com/')) return asPngResponse(681, 500)
    return new Response('unexpected', { status: 500 })
  }
  let id = 0
  const result = await searchImages({
    query: 'red panda tree branch', count: 1, attachments: {}, config: normalizeConfig(),
    deps: {
      fetchImpl,
      lookup: async () => [{ address: '93.184.216.34', family: 4 }],
      saveImage: async (input) => {
        id += 1
        const dims = readImageDimensions(input.data, input.mediaType)
        return { attachmentId: `att-${id}`, mediaType: input.mediaType, bytes: input.data.length, width: dims.width, height: dims.height, name: input.name }
      },
    },
  })
  assert.equal(result.provider, 'baidu-images')
  assert.equal(result.images.length, 1)
  assert.equal(result.images[0].attachment.width, 1500)
  assert.equal(result.images[0].title, 'Red panda on a tree branch')
  assert.equal(result.images[0].domain, 'unsplash.com')
  assert.equal(result.images[0].pageUrl, 'https://www.unsplash.com/photos/panda')
  assert.equal(result.images[0].fallbackThumbnail, undefined)
  assert.equal(requested[0].startsWith('https://image.baidu.com/search/acjson'), true)
  assert.ok(requested.includes('https://origin.example/panda.jpg'))
  assert.ok(!requested.some(url => url.includes('cn.bing.com')))
})

test('search provider auto falls back to Bing when Baidu fails; explicit Baidu never switches', async () => {
  const records = [{ murl: 'https://img.example/fallback.jpg', purl: 'https://site.example/fallback', t: 'Fallback panda', md5: 'fallback' }]
  const requested = []
  const fetchImpl = async (url) => {
    requested.push(url)
    if (url.startsWith('https://image.baidu.com/')) return new Response('unavailable', { status: 503 })
    if (url.startsWith('https://cn.bing.com/images/search')) return new Response(resultsHtml(records), { status: 200 })
    if (url === 'https://img.example/fallback.jpg') return asPngResponse(800, 600)
    return new Response('unexpected', { status: 500 })
  }
  const deps = {
    fetchImpl, lookup: async () => [{ address: '93.184.216.34', family: 4 }],
    saveImage: async (input) => {
      const dims = readImageDimensions(input.data, input.mediaType)
      return { attachmentId: 'fallback-1', mediaType: input.mediaType, bytes: input.data.length, width: dims.width, height: dims.height, name: input.name }
    },
  }
  const auto = await searchImages({ query: 'fallback panda', count: 1, attachments: {}, config: normalizeConfig(), deps })
  assert.equal(auto.provider, 'bing-images')
  assert.equal(auto.images[0].attachment.width, 800)
  assert.equal(requested[0].startsWith('https://image.baidu.com/'), true)
  assert.ok(requested.some(url => url.startsWith('https://cn.bing.com/images/search')))
  const before = requested.length
  await assert.rejects(
    searchImages({ query: 'fallback panda', count: 1, attachments: {}, config: normalizeConfig({ search: { provider: 'baidu' } }), deps }),
    error => error.code === ERROR_CODES.SEARCH_FAILED && /HTTP 503/.test(error.message),
  )
  assert.equal(requested.length, before + 1)
  assert.equal(requested.at(-1).startsWith('https://image.baidu.com/'), true)
})
