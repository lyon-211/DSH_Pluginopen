import { Buffer } from 'node:buffer'

/** A byte-valid-enough PNG header for dimension/sniff tests; not a full decoder fixture. */
export function pngBytes(width = 640, height = 480, padding = 64) {
  const buffer = Buffer.alloc(24 + padding)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buffer, 0)
  buffer.writeUInt32BE(13, 8)
  buffer.write('IHDR', 12, 'ascii')
  buffer.writeUInt32BE(width, 16)
  buffer.writeUInt32BE(height, 20)
  return buffer
}

export function jpegBytes(width = 640, height = 480) {
  const buffer = Buffer.alloc(16)
  buffer[0] = 0xff; buffer[1] = 0xd8
  buffer[2] = 0xff; buffer[3] = 0xc0
  buffer.writeUInt16BE(0x0011, 4)
  buffer[6] = 8
  buffer.writeUInt16BE(height, 7)
  buffer.writeUInt16BE(width, 9)
  buffer[11] = 3
  return buffer
}

export function asPngResponse(width = 640, height = 480, init = {}) {
  return new Response(pngBytes(width, height), {
    status: 200,
    headers: { 'content-type': 'image/png' },
    ...init,
  })
}

export async function collect(iterable) {
  const out = []
  for await (const value of iterable) out.push(value)
  return out
}
