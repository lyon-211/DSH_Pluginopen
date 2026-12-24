import test from 'node:test'
import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import {
  assertSafeImageUrl,
  downloadImage,
  isPrivateAddress,
  readImageDimensions,
  sniffImageMediaType,
} from '../lib/http.js'
import { asPngResponse, jpegBytes, pngBytes } from './helpers.js'

const publicLookup = async () => [{ address: '93.184.216.34', family: 4 }]

test('address policy blocks private, loopback, link-local, CGNAT, multicast, and local IPv6', () => {
  for (const address of [
    '0.0.0.0', '10.0.0.1', '10.255.255.255', '100.64.0.1', '100.127.255.254', '127.0.0.1', '127.8.9.10',
    '169.254.169.254', '172.16.0.1', '172.31.255.255', '192.0.0.8', '192.0.2.1', '192.168.1.1',
    '198.18.0.1', '198.19.255.255', '198.51.100.1', '203.0.113.2', '224.0.0.1', '240.0.0.1', '255.255.255.255',
    '::', '::1', 'fe80::1', 'fc00::1', 'fd12:3456::1', 'ff02::1', '[::1]', '::ffff:127.0.0.1', '::ffff:7f00:1',
    '::ffff:10.0.0.1', '::ffff:a9fe:a9fe', 'not-an-ip',
  ]) {
    assert.equal(isPrivateAddress(address), true, address)
  }
  for (const address of ['1.1.1.1', '8.8.8.8', '93.184.216.34', '172.15.255.255', '172.32.0.1', '100.63.255.255', '100.128.0.1', '2001:4860:4860::8888', '2606:4700:4700::1111', '::ffff:8.8.8.8']) {
    assert.equal(isPrivateAddress(address), false, address)
  }
})

test('image sniffing identifies signatures, not file extensions or remote MIME claims', () => {
  assert.equal(sniffImageMediaType(pngBytes()), 'image/png')
  assert.equal(sniffImageMediaType(jpegBytes()), 'image/jpeg')
  const gif = Buffer.from('GIF89a', 'ascii')
  assert.equal(sniffImageMediaType(gif), 'image/gif')
  const webp = Buffer.alloc(30)
  webp.write('RIFF', 0, 'ascii'); webp.write('WEBP', 8, 'ascii'); webp.write('VP8X', 12, 'ascii')
  assert.equal(sniffImageMediaType(webp), 'image/webp')
  assert.equal(sniffImageMediaType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')), undefined)
  assert.equal(sniffImageMediaType(Buffer.from('<html><body>not an image</body></html>')), undefined)
  assert.equal(sniffImageMediaType(Buffer.from('GIF87a')), 'image/gif')
  assert.equal(sniffImageMediaType(Buffer.from('GIF88a')), undefined)
})

test('dimension parser covers PNG, JPEG, GIF, and WebP headers', () => {
  assert.deepEqual(readImageDimensions(pngBytes(640, 480)), { width: 640, height: 480 })
  assert.deepEqual(readImageDimensions(jpegBytes(1200, 630)), { width: 1200, height: 630 })
  const gif = Buffer.concat([Buffer.from('GIF89a', 'ascii'), Buffer.alloc(6)])
  gif.writeUInt16LE(321, 6); gif.writeUInt16LE(234, 8)
  assert.deepEqual(readImageDimensions(gif), { width: 321, height: 234 })
  for (const [chunk, width, height] of [['VP8X', 1024, 1536], ['VP8L', 777, 555]]) {
    const webp = Buffer.alloc(30)
    webp.write('RIFF', 0, 'ascii'); webp.write('WEBP', 8, 'ascii'); webp.write(chunk, 12, 'ascii')
    if (chunk === 'VP8X') {
      webp.writeUIntLE(width - 1, 24, 3); webp.writeUIntLE(height - 1, 27, 3)
    } else {
      webp[20] = 0x2f
      webp.writeUInt32LE((width - 1) | ((height - 1) << 14), 21)
    }
    assert.deepEqual(readImageDimensions(webp), { width, height }, chunk)
  }
  assert.equal(readImageDimensions(Buffer.from('nope')), undefined)
})

test('URL policy requires HTTPS unless explicitly relaxed and rejects credentials/custom ports', async () => {
  const ok = await assertSafeImageUrl('https://img.example.com/a.png?x=1', { lookup: publicLookup })
  assert.equal(ok.href, 'https://img.example.com/a.png?x=1')
  await assert.rejects(assertSafeImageUrl('http://img.example.com/a.png', { lookup: publicLookup }), /must use HTTPS/)
  await assert.rejects(assertSafeImageUrl('https://user:pass@img.example.com/a.png', { lookup: publicLookup }), /credentials/)
  await assert.rejects(assertSafeImageUrl('https://img.example.com:8443/a.png', { lookup: publicLookup }), /unsupported port/)
  await assert.rejects(assertSafeImageUrl('https://localhost/a.png', { lookup: publicLookup }), /private hostname/)
  await assert.rejects(assertSafeImageUrl('https://internal.example/a.png', { lookup: async () => [{ address: '10.0.0.8', family: 4 }] }), /non-public/)
  await assert.rejects(assertSafeImageUrl('https://mixed.example/a.png', { lookup: async () => [{ address: '93.184.216.34', family: 4 }, { address: '127.0.0.1', family: 4 }] }), /non-public/)
  assert.equal((await assertSafeImageUrl('http://127.0.0.1:23333/img.png', { allowHttp: true, allowPrivateHosts: true })).href, 'http://127.0.0.1:23333/img.png')
})

test('download follows a public redirect, validates every hop, and returns sniffed dimensions', async () => {
  const calls = []
  const fetchImpl = async (url) => {
    calls.push(url)
    if (url === 'https://img.example/start') return new Response(null, { status: 302, headers: { location: '/final.png' } })
    return asPngResponse(800, 600)
  }
  const image = await downloadImage('https://img.example/start', { fetchImpl, lookup: publicLookup, timeoutMs: 2000 })
  assert.deepEqual(calls, ['https://img.example/start', 'https://img.example/final.png'])
  assert.equal(image.mediaType, 'image/png')
  assert.equal(image.width, 800)
  assert.equal(image.height, 600)
  assert.equal(image.finalUrl, 'https://img.example/final.png')
  assert.equal(image.data.length, pngBytes().length)
})

test('download refuses redirects to private, insecure, or credentialed destinations before connecting', async () => {
  for (const location of ['https://127.0.0.1/secret', 'http://img.example/plain.png', 'https://user:pass@img.example/a.png', 'https://img.example:8443/a.png']) {
    let calls = 0
    const fetchImpl = async () => {
      calls += 1
      return new Response(null, { status: 302, headers: { location } })
    }
    await assert.rejects(downloadImage('https://img.example/start', { fetchImpl, lookup: publicLookup, timeoutMs: 2000 }), /non-public|HTTPS|credentials|unsupported port/u, location)
    assert.equal(calls, 1, location)
  }
})

test('download enforces byte ceilings, redirect limits, status, and byte-level format checks', async () => {
  await assert.rejects(
    downloadImage('https://img.example/huge.png', { fetchImpl: async () => asPngResponse(640, 480, { headers: { 'content-length': '999999' } }), lookup: publicLookup, maxBytes: 1024 }),
    /byte limit/,
  )
  const big = pngBytes(640, 480, 2048)
  await assert.rejects(
    downloadImage('https://img.example/big.png', { fetchImpl: async () => new Response(big, { status: 200 }), lookup: publicLookup, maxBytes: 512 }),
    /byte limit/,
  )
  await assert.rejects(
    downloadImage('https://img.example/error.png', { fetchImpl: async () => new Response('<html>no</html>', { status: 200, headers: { 'content-type': 'image/png' } }), lookup: publicLookup }),
    /not a supported/,
  )
  await assert.rejects(
    downloadImage('https://img.example/missing.png', { fetchImpl: async () => new Response('no', { status: 404 }), lookup: publicLookup }),
    /HTTP 404/,
  )
  await assert.rejects(
    downloadImage('https://img.example/loop.png', { fetchImpl: async () => new Response(null, { status: 302, headers: { location: 'https://img.example/loop.png' } }), lookup: publicLookup, maxRedirects: 2 }),
    /Too many image redirects/,
  )
  await assert.rejects(
    downloadImage('https://img.example/start', { fetchImpl: async () => new Response(null, { status: 302, headers: { location: 'https://img.example/next' } }), lookup: publicLookup, maxRedirects: 0 }),
    /Too many image redirects/,
  )
})
