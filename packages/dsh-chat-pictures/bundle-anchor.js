/**
 * Top-level bundle anchor for dsh-chat-pictures.
 *
 * DSH discovers a browser bundle through an enabled top-level Loader entry.
 * This entry is intentionally inert: it registers no tool, service, or page
 * contribution. The real Host tool lives in `chat-plugin.js` (exported as
 * `dsh-chat-pictures/chat`) and is mounted only inside the built-in `chat`
 * agent preset by cordis.patch.yml.
 */
export const name = 'chat-pictures-anchor'

export function apply() {}
