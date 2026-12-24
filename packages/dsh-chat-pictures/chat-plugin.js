/**
 * Chat-preset half of dsh-chat-pictures.
 *
 * The bundle patch mounts this plugin *inside* the `chat` agent preset and
 * nowhere else. It registers one tool, `show_pictures`, on that preset's
 * scoped tool registry. Environment plumbing lives behind small Node-only
 * modules so the tool can be tested without a running Harness.
 */
import { registerPictures } from './lib/tool.js'

export const name = 'chat-pictures'

/** Services the chat-scoped tool needs before it may activate. */
export const inject = ['tools', 'attachments', 'agents']

/**
 * Activate the chat preset's picture tool.
 * @param {any} ctx chat-preset-scoped Host context
 * @param {unknown} config optional plugin configuration
 */
export function apply(ctx, config) {
  registerPictures(ctx, config)
}
