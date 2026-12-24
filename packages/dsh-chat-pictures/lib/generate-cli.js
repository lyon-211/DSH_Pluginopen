/** Optional AI image generation through the authenticated Bailian (`bl`) CLI. */
import { spawn } from 'node:child_process'
import { accessSync, constants as fsConstants, existsSync, statSync } from 'node:fs'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { ERROR_CODES, PicturesError, errorMessage } from './errors.js'
import { sniffImageMediaType } from './http.js'
import { ASPECT_RATIOS, truncateTitle } from './intent.js'

const MAX_LOG_CHARS = 64 * 1024
const EXTENSIONS = Object.freeze({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' })
const IMAGE_FILE = /\.(?:png|jpe?g|webp|gif)$/iu

function isValidExecutable(file) {
  try {
    if (!statSync(file).isFile()) return false
    if (process.platform !== 'win32') accessSync(file, fsConstants.X_OK)
    return true
  } catch {
    return false
  }
}

/**
 * Resolve a command to an absolute executable without invoking a shell. On
 * Windows a bare command tries PATHEXT suffixes (notably `bl.exe`); `.cmd`
 * and `.bat` shims are returned so the caller can refuse them explicitly.
 * @param {string} command
 * @param {{ env?: Record<string,string|undefined>, platform?: NodeJS.Platform }} [options]
 * @returns {string | undefined}
 */
export function resolveExecutable(command, { env = process.env, platform = process.platform } = {}) {
  if (typeof command !== 'string' || command.trim().length === 0) return undefined
  command = command.trim()
  const isWindows = platform === 'win32'
  const directories = path.isAbsolute(command) || command.includes('/') || command.includes('\\')
    ? ['']
    : (env.PATH ?? env.Path ?? '').split(path.delimiter).filter(Boolean)
  const names = [command]
  if (isWindows && path.extname(command) === '') {
    const pathExt = env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD'
    for (const extension of pathExt.split(';').filter(Boolean)) names.push(`${command}${extension.toLowerCase()}`)
  }
  for (const directory of directories) {
    for (const name of names) {
      const candidate = directory === '' ? name : path.join(directory, name)
      if (isValidExecutable(candidate)) return existsSync(candidate) ? path.resolve(candidate) : candidate
    }
  }
  return undefined
}

/**
 * Build the documented `bl image generate` invocation without any shell text.
 * An empty configured model is intentionally omitted so the active Bailian
 * profile keeps choosing its default model.
 * @param {{ prompt: string, count: number, aspect: string, outDir: string, config: ReturnType<typeof import('./config.js').normalizeConfig> }} input
 * @returns {string[]}
 */
export function buildBailianArgs({ prompt, count, aspect, outDir, config }) {
  const args = [
    'image', 'generate',
    '--prompt', prompt,
    '--size', ASPECT_RATIOS[aspect] ?? ASPECT_RATIOS.landscape,
    '--n', String(count),
    '--out-dir', outDir,
    '--out-prefix', 'chat-picture',
    '--output', 'json',
    '--quiet',
  '--watermark', String(config.generation.bailianCli.watermark),
    '--biz-from', 'dsh-chat-pictures',
  ]
  if (config.generation.bailianCli.model.length > 0) args.push('--model', config.generation.bailianCli.model)
  if (count > 1) args.push('--concurrent', String(Math.min(count, 2)))
  return args
}

/**
 * Remove ANSI/control sequences and keep a bounded tail suitable for a tool
 * error. The full command output is never persisted or sent to the browser.
 * @param {string} value
 * @param {number} [max]
 */
export function sanitizeCommandOutput(value, max = 500) {
  if (typeof value !== 'string') return ''
  const plain = value
    .replace(/\u001b\[[0-?]*[ -/]*[@-~]/gu, '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/gu, ' ')
    .replace(/\r/gu, '')
  const lines = plain.split('\n').map(line => line.replace(/\s+/gu, ' ').trim()).filter(Boolean)
  const tail = lines.slice(-3).join(' | ')
  return Array.from(tail).slice(0, max).join('')
}

/**
 * Spawn one child process with a wall-clock timeout, cancellation, bounded
 * captures, no shell, and an explicit environment.
 * @param {string} executable
 * @param {string[]} args
 * @param {{ timeoutMs: number, signal?: AbortSignal, env: Record<string,string|undefined>, spawnImpl?: typeof spawn }} options
 * @returns {Promise<{ code: number | null, stdout: string, stderr: string }>}
 */
export function runProcess(executable, args, { timeoutMs, signal, env, spawnImpl = spawn }) {
  return new Promise((resolve, reject) => {
    let settled = false
    let timedOut = false
    let stdout = ''
    let stderr = ''
    let child
    const finish = (fn, value) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      fn(value)
    }
    const kill = () => {
      try { child?.kill('SIGKILL') } catch {}
    }
    const onAbort = () => { kill() }
    try {
      child = spawnImpl(executable, args, {
        cwd: tmpdir(),
        env,
        shell: false,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
    } catch (error) {
      reject(error)
      return
    }
    const timer = setTimeout(() => {
      timedOut = true
      kill()
    }, timeoutMs)
    if (signal !== undefined) {
      if (signal.aborted) onAbort()
      else signal.addEventListener('abort', onAbort, { once: true })
    }
    child.stdout?.on('data', chunk => {
      if (stdout.length < MAX_LOG_CHARS) stdout += String(chunk).slice(0, MAX_LOG_CHARS - stdout.length)
    })
    child.stderr?.on('data', chunk => {
      if (stderr.length < MAX_LOG_CHARS) stderr += String(chunk).slice(0, MAX_LOG_CHARS - stderr.length)
    })
    child.on('error', error => finish(reject, error))
    child.on('close', (code, closeSignal) => {
      if (timedOut) finish(reject, new Error(`Bailian CLI timed out after ${Math.round(timeoutMs / 1000)}s`))
      else if (signal?.aborted) finish(reject, signal.reason instanceof Error ? signal.reason : new Error('Image generation was aborted'))
      else if (code !== 0) finish(resolve, { code: code ?? -1, stdout, stderr: stderr || `exited with ${closeSignal ?? 'unknown status'}` })
      else finish(resolve, { code: 0, stdout, stderr })
    })
  })
}

/**
 * Generate images via the user's authenticated Bailian CLI profile and commit
 * the returned files as durable attachments. No API key is read or stored.
 * @param {{
 *   prompt: string,
 *   count: number,
 *   title: string,
 *   aspect: string,
 *   config: ReturnType<typeof import('./config.js').normalizeConfig>,
 *   attachments: { saveImage: (input: {data: Uint8Array, mediaType: string, name?: string}) => Promise<any> },
 *   signal?: AbortSignal,
 *   deps?: {
 *     resolveExecutable?: (command: string) => string | undefined,
 *     runProcess?: typeof runProcess,
 *     saveImage?: (input: any) => Promise<any>,
 *   },
 * }} input
 */
export async function generateWithBailian({ prompt, count, title, aspect, config, attachments, signal, deps = {} }) {
  const command = config.generation.bailianCli.command
  const executable = (deps.resolveExecutable ?? resolveExecutable)(command)
  if (executable === undefined) {
    throw new PicturesError(
      `AI image generation is unavailable: could not find the Bailian CLI command "${command}". Install the Bailian CLI and run "bl auth login --console", or set generation.bailianCli.command to the executable path. Web image search is still available with source:"search".`,
      ERROR_CODES.GENERATION_UNAVAILABLE,
    )
  }
  if (/\.(?:cmd|bat)$/iu.test(executable)) {
    throw new PicturesError(
      `AI image generation is unavailable: "${executable}" is a shell shim; set generation.bailianCli.command to the real bailian/bl executable so prompts are never passed through a shell.`,
      ERROR_CODES.GENERATION_UNAVAILABLE,
    )
  }

  const outDir = await mkdtemp(path.join(tmpdir(), 'dsh-chat-pictures-'))
  const saveImage = deps.saveImage ?? (input => attachments.saveImage(input))
  try {
    const args = buildBailianArgs({ prompt, count, aspect, outDir, config })
    let result
    try {
      result = await (deps.runProcess ?? runProcess)(executable, args, {
        timeoutMs: config.generation.timeoutMs,
        signal,
        env: {
          ...process.env,
          NO_COLOR: '1',
          BAILIAN_CALLER_TYPE: 'script',
          BAILIAN_CALLER_NAME: 'dsh-chat-pictures',
        },
      })
    } catch (error) {
      if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : error
      throw new PicturesError(`AI image generation failed: ${sanitizeCommandOutput(errorMessage(error))}`, ERROR_CODES.GENERATION_FAILED, { cause: error })
    }
    if (result.code !== 0) {
      const detail = sanitizeCommandOutput(result.stderr || result.stdout) || `Bailian CLI exited with code ${result.code}`
      throw new PicturesError(`AI image generation failed: ${detail}`, ERROR_CODES.GENERATION_FAILED)
    }
    if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : new Error('Image generation was aborted')

    const entries = await readdir(outDir, { withFileTypes: true })
    const files = entries.filter(entry => entry.isFile() && IMAGE_FILE.test(entry.name)).map(entry => entry.name).sort()
    if (files.length === 0) {
      throw new PicturesError('AI image generation failed: the Bailian CLI reported success but wrote no image files to the output directory.', ERROR_CODES.GENERATION_FAILED)
    }

    const images = []
    let lastFailure = ''
    for (const file of files) {
      if (images.length >= count) break
      let bytes
      try {
        bytes = await readFile(path.join(outDir, file))
      } catch (error) {
        lastFailure = errorMessage(error)
        continue
      }
      const mediaType = sniffImageMediaType(bytes)
      if (mediaType === undefined) {
        lastFailure = `${file} is not a supported image format`
        continue
      }
      try {
        const attachment = await saveImage({
          data: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength),
          mediaType,
          name: `chat-ai-picture-${images.length + 1}.${EXTENSIONS[mediaType]}`,
        })
        const suffix = files.length > 1 ? ` (${images.length + 1}/${Math.min(files.length, count)})` : ''
        images.push({ attachment, title: truncateTitle(`${title}${suffix}`, 120) })
      } catch (error) {
        lastFailure = errorMessage(error)
      }
    }
    if (images.length === 0) {
      throw new PicturesError(`AI image generation failed: no generated image could be stored${lastFailure ? ` (${sanitizeCommandOutput(lastFailure, 180)})` : ''}`, ERROR_CODES.GENERATION_FAILED)
    }
    return {
      provider: 'bailian-cli',
      images,
      ...(config.generation.bailianCli.model.length === 0 ? {} : { model: config.generation.bailianCli.model }),
    }
  } finally {
    await rm(outDir, { recursive: true, force: true }).catch(() => {})
  }
}
