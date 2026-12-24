/** Error codes shared by the Host tool and mirrored by the Client view. */
export const ERROR_CODES = Object.freeze({
  INVALID_ARGS: 'CHAT_PICTURES_INVALID_ARGS',
  SEARCH_FAILED: 'CHAT_PICTURES_SEARCH_FAILED',
  NO_IMAGES: 'CHAT_PICTURES_NO_IMAGES',
  GENERATION_UNAVAILABLE: 'CHAT_PICTURES_GENERATION_UNAVAILABLE',
  GENERATION_FAILED: 'CHAT_PICTURES_GENERATION_FAILED',
  GENERATION_BUDGET: 'CHAT_PICTURES_GENERATION_BUDGET',
  NEEDS_AGENT: 'CHAT_PICTURES_NEEDS_AGENT',
})

/** Error carrying a stable machine code through the tool result envelope. */
export class PicturesError extends Error {
  /**
   * @param {string} message concise model- and user-readable explanation
   * @param {string} code one of ERROR_CODES
   * @param {{ cause?: unknown }} [options]
   */
  constructor(message, code, options) {
    super(message, options)
    this.name = 'PicturesError'
    this.code = code
  }
}

/**
 * Turn an unknown thrown value into a short single-line message.
 * @param {unknown} error
 * @returns {string}
 */
export function errorMessage(error) {
  if (error instanceof Error) return error.message
  return String(error)
}
