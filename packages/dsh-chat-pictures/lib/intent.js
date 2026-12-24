/** Pure request parsing and the cost-aware source policy. */
import { ERROR_CODES, PicturesError } from './errors.js'

export const ASPECT_RATIOS = Object.freeze({ landscape: '16:9', square: '1:1', portrait: '3:4' })
export const SOURCE_CHOICES = Object.freeze(['auto', 'search', 'generate'])

const WORD_PATTERN = /[\p{L}\p{N}]+/gu
const CJK_PATTERN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u

// Creative-media cues. The list deliberately stays narrow: auto mode is
// search-first because search has no per-image generation charge.
const GENERATE_CUES = [
  /(?:生成|绘制|帮我画|给我画|请画|画一(?:张|幅|个)?|画个|画张|画幅|创作|原创|设计一(?:张|个|幅)?|设计个|设计张|想象|虚构|概念图|插画|手绘|水彩|油画|素描|卡通|动漫|二次元|像素风|赛博朋克|矢量图|图标|标志|logo|海报|壁纸|表情包|贴纸|漫画|风格化|以.{1,24}?风格)/iu,
  /\b(?:draw|drawing|illustrat(?:e|ion|ed)|generate|create|design|artwork|concept art|original|imagine|imaginary|fantasy|fictional|sci[- ]?fi|cyberpunk|anime|cartoon|watercolor|oil painting|sketch|pixel art|vector|logo|icon|poster|wallpaper|avatar|sticker|meme|in the style of|isometric|3d render|render of)\b/iu,
]

/**
 * Whether an auto-mode request needs new, bespoke imagery rather than a real
 * reference that web image search can reasonably supply.
 * @param {string} query
 * @param {string} [style]
 * @returns {boolean}
 */
export function wantsGeneratedVisual(query, style = '') {
  if (style.trim().length > 0) return true
  return GENERATE_CUES.some(pattern => pattern.test(query))
}

/**
 * Resolve requested `auto | search | generate` to the actual first source.
 * Explicit choices are never silently changed here; runtime fallback belongs
 * to the executor and is recorded in the result metadata.
 * @param {{ requested: string, query: string, style?: string, generationEnabled: boolean }} input
 * @returns {'search' | 'generate'}
 */
export function decideSource({ requested, query, style = '', generationEnabled }) {
  if (requested === 'search' || requested === 'generate') return requested
  if (requested !== 'auto') throw new PicturesError(`Unknown source "${requested}"`, ERROR_CODES.INVALID_ARGS)
  if (!generationEnabled) return 'search'
  return wantsGeneratedVisual(query, style) ? 'generate' : 'search'
}

function collapse(value) {
  return value.replace(/\s+/gu, ' ').trim()
}

/**
 * Trim a display title on code-point boundaries.
 * @param {string} value
 * @param {number} [max]
 * @returns {string}
 */
export function truncateTitle(value, max = 64) {
  const clean = collapse(value)
  const chars = Array.from(clean)
  if (chars.length <= max) return clean
  return `${chars.slice(0, Math.max(1, max - 1)).join('').trimEnd()}…`
}

/**
 * Lower-case, punctuation-free search terms used only for a small local
 * relevance nudge; Bing's own ranking remains the primary signal.
 * @param {string} value
 * @returns {string[]}
 */
export function queryTerms(value) {
  const normalized = value.normalize('NFKC').toLocaleLowerCase()
  const terms = normalized.match(WORD_PATTERN) ?? []
  return [...new Set(terms.filter(term => term.length > 0))]
}

/**
 * @param {string} value
 * @returns {boolean}
 */
export function hasCjk(value) {
  return CJK_PATTERN.test(value)
}

/**
 * Validate and normalize the model-supplied arguments. The raw definition is
 * registered below the generated-tool schema helper, so validation is explicit.
 * @param {unknown} input
 * @param {{ maxImages: number }} config
 */
export function parseArguments(input, config) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw new PicturesError('show_pictures arguments must be an object', ERROR_CODES.INVALID_ARGS)
  }
  const args = input
  const query = typeof args.query === 'string' ? collapse(args.query) : ''
  if (query.length === 0) throw new PicturesError('query must be a non-empty string', ERROR_CODES.INVALID_ARGS)
  if (Array.from(query).length > 600) throw new PicturesError('query must be at most 600 characters', ERROR_CODES.INVALID_ARGS)

  const source = args.source === undefined ? 'auto' : args.source
  if (!SOURCE_CHOICES.includes(source)) {
    throw new PicturesError('source must be auto, search, or generate', ERROR_CODES.INVALID_ARGS)
  }
  const count = args.count === undefined ? 1 : args.count
  if (!Number.isSafeInteger(count) || count < 1 || count > config.maxImages) {
    throw new PicturesError(`count must be an integer from 1 to ${config.maxImages}`, ERROR_CODES.INVALID_ARGS)
  }
  const aspect = args.aspect === undefined ? 'landscape' : args.aspect
  if (!Object.hasOwn(ASPECT_RATIOS, aspect)) {
    throw new PicturesError('aspect must be landscape, square, or portrait', ERROR_CODES.INVALID_ARGS)
  }
  let title = ''
  if (args.title !== undefined) {
    if (typeof args.title !== 'string') throw new PicturesError('title must be a string', ERROR_CODES.INVALID_ARGS)
    title = truncateTitle(args.title, 64)
  }
  let style = ''
  if (args.style !== undefined) {
    if (typeof args.style !== 'string') throw new PicturesError('style must be a string', ERROR_CODES.INVALID_ARGS)
    style = collapse(args.style)
    if (Array.from(style).length > 160) throw new PicturesError('style must be at most 160 characters', ERROR_CODES.INVALID_ARGS)
  }
  return { query, source, count, aspect, title: title || truncateTitle(query, 64), style }
}

/**
 * Build the user-turn prompt handed to the image model. The model writes the
 * self-contained visual brief; style is appended rather than replacing intent.
 * @param {string} query
 * @param {string} [style]
 * @returns {string}
 */
export function buildGenerationPrompt(query, style = '') {
  return style.trim() ? `${query.trim()}\nVisual style: ${style.trim()}` : query.trim()
}
