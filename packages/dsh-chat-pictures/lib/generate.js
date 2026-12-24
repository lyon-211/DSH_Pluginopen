/** Generation provider dispatcher. The default is a direct HTTP API, never a CLI. */
import { generateWithBailian } from './generate-cli.js'
import { generateWithOpenAI } from './generate-openai.js'

/**
 * @param {Parameters<typeof generateWithOpenAI>[0]} input
 */
export async function generateImages(input) {
  if (input.config.generation.provider === 'bailian-cli') return generateWithBailian(input)
  return generateWithOpenAI(input)
}

export { generateWithBailian, generateWithOpenAI }
