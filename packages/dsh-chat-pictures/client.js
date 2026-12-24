/**
 * Browser half of dsh-chat-pictures.
 *
 * Claims only the `show_pictures` tool view. Outside Chat there is no such
 * tool, so this registration stays dormant. The success state is deliberately
 * not a tool card: it renders borderless editorial figures that sit between
 * assistant paragraphs, with a quiet source credit overlaid on each image.
 * Pictures live in the tool result's durable presentation metadata and are
 * loaded through Chat's authorized image loader.
 */
window.__ModuleLoader__.load({
  id: 'dsh-chat-pictures',
  factory(require) {
    const React = require('react')
    const ReactDOM = require('react-dom')
    const h = React.createElement
    const { useCallback, useEffect, useMemo, useRef, useState } = React

    const TOOL_NAME = 'show_pictures'
    const NS = 'chatPictures'

    const DICT = {
      zh: {
        'loading.auto': '正在为你配图…',
        'loading.search': '正在寻找合适的图片…',
        'loading.generate': '正在生成图片…',
        'ai.label': 'AI 生成',
        'ai.aria': 'AI 生成的图片',
        'source.aria': '查看来源：{domain}',
        'source.fallbackAria': '查看图片来源：{title}',
        'notice.search-fallback': '网络搜索没有找到合适的图片，已改用 AI 生成。',
        'notice.generation-fallback': 'AI 生成暂不可用，已改为展示网络图片。',
        'notice.budget-trimmed': '已达到本轮 AI 生成上限，仅生成部分图片。',
        'error.title': '未能配图',
        'error.generic': '这次没有找到可以展示的图片。',
        'error.noImages': '没有找到合适的高质量图片，可以换个更具体的说法再试。',
        'error.searchFailed': '搜索图片时遇到问题，请稍后重试。',
        'error.generationUnavailable': 'AI 生成暂不可用，请先配置生图服务的密钥或地址，也可以改用网络图片。',
        'error.generationFailed': 'AI 生成失败，请检查生图服务配置，或稍后改用网络图片。',
        'error.generationBudget': '本轮 AI 生成图片数量已达上限，可以改用网络图片或下一轮再试。',
        'error.invalidArgs': '配图请求的参数无效。',
        'error.details': '详细信息',
        'loading.image': '正在加载图片…',
        'loadFailed': '图片加载失败',
        'reload': '重新加载',
        'openOriginal': '查看大图：{title}',
        'lightbox.title': '图片预览',
        'lightbox.close': '关闭预览',
        'lightbox.openSource': '查看来源',
        'lightbox.aiNotice': 'AI 生成',
      },
      en: {
        'loading.auto': 'Adding a picture…',
        'loading.search': 'Finding a suitable picture…',
        'loading.generate': 'Creating an image…',
        'ai.label': 'AI-generated',
        'ai.aria': 'AI-generated image',
        'source.aria': 'View source: {domain}',
        'source.fallbackAria': 'View image source: {title}',
        'notice.search-fallback': 'Web search found nothing suitable, so this was AI-generated instead.',
        'notice.generation-fallback': 'AI generation was unavailable, so this is a web image instead.',
        'notice.budget-trimmed': 'The per-turn AI image limit was reached, so fewer images were generated.',
        'error.title': 'Could not add a picture',
        'error.generic': 'No usable picture was found this time.',
        'error.noImages': 'No suitable high-quality image was found. Try a more specific request.',
        'error.searchFailed': 'Something went wrong while searching for a picture. Please try again.',
        'error.generationUnavailable': 'AI generation is unavailable. Configure an image-provider key or endpoint, or use web images.',
        'error.generationFailed': 'AI generation failed. Check the image-provider configuration, or fall back to web images.',
        'error.generationBudget': 'The AI image limit for this turn was reached. Use web images or try again next turn.',
        'error.invalidArgs': 'The picture request arguments were invalid.',
        'error.details': 'Technical details',
        'loading.image': 'Loading image…',
        'loadFailed': 'Image failed to load',
        'reload': 'Reload',
        'openOriginal': 'View larger: {title}',
        'lightbox.title': 'Picture preview',
        'lightbox.close': 'Close preview',
        'lightbox.openSource': 'View source',
        'lightbox.aiNotice': 'AI-generated',
      },
    }

    const CSS = `
.dshp-inline {
  display: flex;
  flex-direction: column;
  gap: 10px;
  box-sizing: border-box;
  width: 100%;
  max-width: 100%;
  margin: 15px 0 17px;
  padding: 0;
  color: var(--dsw-alias-label-primary);
  font-size: 14px;
  line-height: 1.5;
}
.dshp-inline *, .dshp-inline *::before, .dshp-inline *::after { box-sizing: border-box; }
.dshp-figure { position: relative; display: flex; justify-content: center; width: 100%; min-width: 0; }
.dshp-frame {
  position: relative;
  width: 100%;
  aspect-ratio: 4 / 3;
  overflow: hidden;
  border-radius: 16px;
  background: var(--dsw-alias-bg-layer-2);
  isolation: isolate;
}
.dshp-frame[data-loaded="true"] {
  /* Match the frame to the image's own ratio. A tall portrait therefore gets a
     narrower centered figure (no grey letterbox bars), and the source credit
     stays anchored to the image edge instead of the column edge. */
  aspect-ratio: auto;
  width: min(100%, calc(min(80vh, 760px) * var(--dshp-ratio, 1.5)));
}
.dshp-frame[data-loaded="true"] .dshp-image-button { height: auto; }
.dshp-image-button {
  display: block;
  width: 100%;
  margin: 0;
  padding: 0;
  border: 0;
  border-radius: 16px;
  background: transparent;
  color: inherit;
  font: inherit;
  line-height: 0;
  cursor: zoom-in;
}
.dshp-image-button img {
  display: block;
  width: 100%;
  height: auto;
  max-height: min(80vh, 760px);
  object-fit: contain;
  border: 0;
  background: var(--dsw-alias-bg-layer-2);
}
.dshp-image-button:focus-visible, .dshp-credit:focus-visible, .dshp-lightbox-close:focus-visible, .dshp-lightbox-link:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary);
  outline-offset: -2px;
}
.dshp-scrim {
  position: absolute;
  inset: auto 0 0 0;
  height: 92px;
  pointer-events: none;
  background: linear-gradient(to top, color-mix(in srgb, var(--dsw-alias-bg-base) 78%, transparent) 0%, color-mix(in srgb, var(--dsw-alias-bg-base) 34%, transparent) 48%, transparent 100%);
}
.dshp-credit {
  position: absolute;
  left: 14px;
  bottom: 12px;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: calc(100% - 28px);
  padding: 2px 4px;
  margin: -2px -4px;
  border-radius: 6px;
  color: var(--dsw-alias-label-primary);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: .01em;
  line-height: 1.45;
  text-decoration: none;
  text-shadow: 0 1px 2px color-mix(in srgb, var(--dsw-alias-bg-base) 70%, transparent);
  white-space: nowrap;
  overflow: hidden;
  cursor: pointer;
}
.dshp-credit span { overflow: hidden; text-overflow: ellipsis; }
.dshp-credit svg { flex: 0 0 auto; }
.dshp-credit:hover { text-decoration: underline; }
span.dshp-credit { cursor: default; }
.dshp-image-loading {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  width: 100%;
  height: 100%;
  min-height: 180px;
  color: var(--dsw-alias-label-secondary);
  font-size: 12.5px;
}
.dshp-tile-error {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  width: 100%;
  min-height: 210px;
  padding: 18px;
  border: 0;
  border-radius: 16px;
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-secondary);
  font: inherit;
  font-size: 12.5px;
  text-align: center;
  cursor: pointer;
}
.dshp-tile-error-text { display: inline-flex; align-items: center; gap: 5px; }
.dshp-tile-error-retry { display: inline-flex; align-items: center; gap: 4px; color: var(--dsw-alias-brand-primary); font-weight: 500; }
.dshp-spinner {
  display: inline-block;
  flex: 0 0 auto;
  width: 14px;
  height: 14px;
  border: 2px solid color-mix(in srgb, currentColor 24%, transparent);
  border-top-color: currentColor;
  border-radius: 50%;
  animation: dshp-spin .8s linear infinite;
}
.dshp-skeleton {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  overflow: hidden;
  border-radius: 16px;
  background:
    radial-gradient(circle at 26% 32%, color-mix(in srgb, var(--dsw-alias-brand-primary) 13%, transparent), transparent 56%),
    var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-secondary);
  font-size: 12.5px;
}
.dshp-skeleton[data-aspect="landscape"] { aspect-ratio: 16 / 9; }
.dshp-skeleton[data-aspect="square"] { aspect-ratio: 1 / 1; max-width: 560px; }
.dshp-skeleton[data-aspect="portrait"] { aspect-ratio: 3 / 4; max-width: 430px; }
.dshp-skeleton::after {
  position: absolute;
  inset: 0;
  content: '';
  background: linear-gradient(100deg, transparent 18%, color-mix(in srgb, var(--dsw-alias-label-primary) 7%, transparent) 48%, transparent 78%);
  transform: translateX(-100%);
  animation: dshp-shimmer 1.7s ease-in-out infinite;
}
.dshp-skeleton-label {
  position: relative;
  z-index: 1;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 7px 12px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--dsw-alias-bg-layer-1) 68%, transparent);
  backdrop-filter: blur(6px);
  -webkit-backdrop-filter: blur(6px);
}
.dshp-note {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  padding: 0 2px;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 1.5;
}
.dshp-note svg { flex: 0 0 auto; margin-top: 2px; opacity: .9; }
.dshp-inline-error {
  gap: 0;
  padding: 11px 13px;
  border: 1px solid color-mix(in srgb, var(--dsw-alias-state-error-primary) 24%, var(--dsw-alias-border-l1));
  border-radius: 13px;
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 6%, var(--dsw-alias-bg-layer-1));
}
.dshp-error-line {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  color: var(--dsw-alias-label-primary);
  font-size: 13px;
  line-height: 1.55;
}
.dshp-error-line svg { flex: 0 0 auto; margin-top: 2px; color: var(--dsw-alias-state-error-primary); }
.dshp-error-detail {
  margin: 6px 0 0 23px;
  color: var(--dsw-alias-label-secondary);
  font-size: 11.5px;
  line-height: 1.5;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.dshp-lightbox {
  position: fixed;
  inset: 0;
  z-index: 2147483000;
  display: flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  padding: 22px;
  background: color-mix(in srgb, var(--dsw-alias-bg-base) 82%, transparent);
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
  animation: dshp-fade .16s ease-out;
}
.dshp-lightbox-panel {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  max-width: min(94vw, 1240px);
  max-height: 94vh;
  min-width: 0;
}
.dshp-lightbox-image {
  display: block;
  max-width: min(92vw, 1200px);
  max-height: calc(100vh - 142px);
  object-fit: contain;
  border: 1px solid color-mix(in srgb, var(--dsw-alias-border-l2) 55%, transparent);
  border-radius: 12px;
  background: var(--dsw-alias-bg-layer-2);
  box-shadow: 0 18px 52px color-mix(in srgb, var(--dsw-alias-bg-base) 58%, transparent);
}
.dshp-lightbox-close {
  position: absolute;
  top: -6px;
  right: -6px;
  z-index: 2;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  padding: 0;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 50%;
  background: var(--dsw-alias-bg-overlay);
  color: var(--dsw-alias-label-primary);
  cursor: pointer;
  box-shadow: 0 4px 16px color-mix(in srgb, var(--dsw-alias-bg-base) 35%, transparent);
}
.dshp-lightbox-close:hover { background: var(--dsw-alias-bg-layer-2); }
.dshp-lightbox-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: center;
  gap: 6px 14px;
  max-width: min(88vw, 1100px);
  padding: 0 6px;
  color: var(--dsw-alias-label-secondary);
  font-size: 12.5px;
  line-height: 1.5;
  text-align: center;
}
.dshp-lightbox-caption { color: var(--dsw-alias-label-primary); overflow-wrap: anywhere; }
.dshp-lightbox-link {
  flex: 0 0 auto;
  color: var(--dsw-alias-brand-primary);
  font-weight: 500;
  text-decoration: none;
}
.dshp-lightbox-link:hover { text-decoration: underline; }
.dshp-lightbox-ai {
  flex: 0 0 auto;
  padding: 1px 7px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 12%, transparent);
  color: var(--dsw-alias-brand-primary);
  font-size: 11px;
  font-weight: 500;
}
@keyframes dshp-spin { to { transform: rotate(360deg); } }
@keyframes dshp-shimmer { 0% { transform: translateX(-100%); } 55%, 100% { transform: translateX(100%); } }
@keyframes dshp-fade { from { opacity: 0; } to { opacity: 1; } }
@media (max-width: 460px) {
  .dshp-inline { margin: 13px 0 15px; }
  .dshp-frame, .dshp-image-button { border-radius: 14px; }
  .dshp-credit { left: 12px; bottom: 10px; }
  .dshp-lightbox { padding: 12px; }
  .dshp-lightbox-close { top: -10px; right: -4px; }
  .dshp-skeleton[data-aspect="portrait"] { max-width: 72%; }
}
@media (prefers-reduced-motion: reduce) {
  .dshp-spinner, .dshp-skeleton::after, .dshp-lightbox { animation: none; }
}
`

    function interpolate(template, params) {
      return template.replace(/\{(\w+)\}/gu, (match, key) => params && params[key] !== undefined ? String(params[key]) : match)
    }

    function makeTranslator(t) {
      if (typeof t === 'function') return t
      return (key, params) => interpolate(DICT.en[key] ?? key, params)
    }

    function IconPicture({ size = 15 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
        h('rect', { x: 3, y: 4, width: 18, height: 16, rx: 3 }),
        h('circle', { cx: 8.3, cy: 9.4, r: 1.5, fill: 'currentColor', stroke: 'none' }),
        h('path', { d: 'M4.2 17.1 9 12.9l4 3.4 2.6-2.1 4.2 3.6' }),
      )
    }

    function IconSparkle({ size = 13 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'currentColor', 'aria-hidden': true },
        h('path', { d: 'M11.5 2.6c.7 4.3 2.1 5.7 6.4 6.4-4.3.7-5.7 2.1-6.4 6.4-.7-4.3-2.1-5.7-6.4-6.4 4.3-.7 5.7-2.1 6.4-6.4Z' }),
        h('path', { d: 'M18.4 14.7c.32 2 1 2.7 3 3-2 .3-2.68 1-3 3-.32-2-1-2.7-3-3 2-.3 2.68-1 3-3Z' }),
      )
    }

    function IconGlobe({ size = 12 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, 'aria-hidden': true },
        h('circle', { cx: 12, cy: 12, r: 9 }),
        h('path', { d: 'M3.5 12h17M12 3c2.6 2.4 4 5.5 4 9s-1.4 6.6-4 9c-2.6-2.4-4-5.5-4-9s1.4-6.6 4-9Z' }),
      )
    }

    function IconWarning({ size = 15 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
        h('path', { d: 'M12 3.7 21 20H3L12 3.7Z' }),
        h('path', { d: 'M12 9.2v5.1' }),
        h('circle', { cx: 12, cy: 17.1, r: 0.9, fill: 'currentColor', stroke: 'none' }),
      )
    }

    function IconClose({ size = 18 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', 'aria-hidden': true },
        h('path', { d: 'M6 6l12 12M18 6 6 18' }),
      )
    }

    function IconRetry({ size = 13 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.9, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
        h('path', { d: 'M20 11a8 8 0 1 0-2.3 6.1M20 4v7h-7' }),
      )
    }

    function IconExternal({ size = 11 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
        h('path', { d: 'M14 5h5v5M19 5l-8 8' }),
      )
    }

    function IconInfo({ size = 13 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', 'aria-hidden': true },
        h('circle', { cx: 12, cy: 12, r: 9 }),
        h('path', { d: 'M12 10.6v5.7' }),
        h('circle', { cx: 12, cy: 7.7, r: 0.95, fill: 'currentColor', stroke: 'none' }),
      )
    }

    function readArg(block, key) {
      try {
        const value = block && block.args && typeof block.args.text === 'function' ? block.args.text(key) : undefined
        if (typeof value === 'string') return value
      } catch {
        // Fall through to parsing the raw argument snapshot.
      }
      try {
        if (block && typeof block.argsRaw === 'string' && block.argsRaw.length > 0) {
          const args = JSON.parse(block.argsRaw)
          return args && typeof args[key] === 'string' ? args[key] : undefined
        }
      } catch {
        // Partial streamed arguments are not valid JSON yet; defaults are fine.
      }
      return undefined
    }

    function validHttpUrl(value) {
      if (typeof value !== 'string' || value.length === 0) return undefined
      try {
        const url = new URL(value)
        return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : undefined
      } catch {
        return undefined
      }
    }

    const MEDIA_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
    const NOTICE_CODES = new Set(['search-fallback', 'generation-fallback', 'budget-trimmed'])

    function parseMeta(meta) {
      if (meta === null || typeof meta !== 'object' || Array.isArray(meta)) return null
      if (meta.source !== 'search' && meta.source !== 'generate') return null
      if (!Array.isArray(meta.images) || meta.images.length === 0) return null
      if (typeof meta.provider !== 'string' || typeof meta.title !== 'string' || typeof meta.query !== 'string') return null
      const images = []
      for (const raw of meta.images.slice(0, 8)) {
        if (raw === null || typeof raw !== 'object' || raw.attachment === null || typeof raw.attachment !== 'object') continue
        const a = raw.attachment
        if (typeof a.attachmentId !== 'string' || a.attachmentId.length === 0 || !MEDIA_TYPES.has(a.mediaType)) continue
        if (![a.width, a.height, a.bytes].every(v => typeof v === 'number' && Number.isFinite(v))) continue
        const attachment = { attachmentId: a.attachmentId, mediaType: a.mediaType, width: a.width, height: a.height, bytes: a.bytes }
        if (typeof a.name === 'string' && a.name.length > 0) attachment.name = a.name
        if (a.originalDimensions && typeof a.originalDimensions.width === 'number' && typeof a.originalDimensions.height === 'number') {
          attachment.originalDimensions = { width: a.originalDimensions.width, height: a.originalDimensions.height }
        }
        const image = {
          attachment,
          title: typeof raw.title === 'string' && raw.title.trim().length > 0 ? raw.title.trim() : meta.title,
        }
        const pageUrl = validHttpUrl(raw.pageUrl)
        if (pageUrl !== undefined) image.pageUrl = pageUrl
        if (typeof raw.domain === 'string' && raw.domain.trim().length > 0) image.domain = raw.domain.trim().slice(0, 120)
        if (raw.fallbackThumbnail === true) image.fallbackThumbnail = true
        images.push(image)
      }
      if (images.length === 0) return null
      return {
        source: meta.source,
        provider: meta.provider.slice(0, 80),
        title: meta.title.trim().length > 0 ? meta.title.trim().slice(0, 200) : meta.query.trim().slice(0, 200),
        query: meta.query.slice(0, 600),
        images,
        model: typeof meta.model === 'string' ? meta.model.slice(0, 100) : undefined,
        noticeCode: typeof meta.noticeCode === 'string' && NOTICE_CODES.has(meta.noticeCode) ? meta.noticeCode : undefined,
      }
    }

    function useAttachmentImage(loadImage, attachment) {
      const id = attachment ? attachment.attachmentId : undefined
      const peek = useCallback(() => {
        try {
          return attachment && loadImage && typeof loadImage.peek === 'function' ? loadImage.peek(attachment) ?? null : null
        } catch {
          return null
        }
      }, [attachment, loadImage])
      const [url, setUrl] = useState(() => peek())
      const [error, setError] = useState(false)
      const [attempt, setAttempt] = useState(0)
      useEffect(() => {
        if (!attachment || typeof loadImage !== 'function') {
          setError(true)
          return undefined
        }
        let live = true
        setError(false)
        const cached = peek()
        if (cached !== null) setUrl(cached)
        Promise.resolve().then(() => loadImage(attachment)).then((next) => {
          if (!live) return
          if (typeof next === 'string' && next.length > 0) setUrl(next)
          else setError(true)
        }).catch(() => { if (live) setError(true) })
        return () => { live = false }
      }, [attachment, id, loadImage, attempt, peek])
      const retry = useCallback(() => {
        setUrl(null)
        setError(false)
        setAttempt(value => value + 1)
      }, [])
      return { url, error, retry }
    }

    function PictureFigure({ image, index, t, loadImage, source, onOpen }) {
      const loaded = useAttachmentImage(loadImage, image.attachment)
      const title = image.title || ''
      const pageUrl = validHttpUrl(image.pageUrl)
      const domain = image.domain || (pageUrl ? (() => { try { return new URL(pageUrl).hostname.replace(/^www\./u, '') } catch { return '' } })() : '')
      let body
      if (loaded.error) {
        body = h('button', { type: 'button', className: 'dshp-tile-error', onClick: loaded.retry, 'aria-label': `${t('loadFailed')} ${title}` },
          h('span', { className: 'dshp-tile-error-text' }, h(IconWarning, { size: 16 }), t('loadFailed')),
          h('span', { className: 'dshp-tile-error-retry' }, h(IconRetry, { size: 12 }), t('reload')),
        )
      } else if (loaded.url === null) {
        body = h('div', { className: 'dshp-image-loading', role: 'status' }, h('span', { className: 'dshp-spinner', 'aria-hidden': true }), h('span', null, t('loading.image')))
      } else {
        body = h('button', {
          type: 'button',
          className: 'dshp-image-button',
          'aria-label': t('openOriginal', { title }),
          title: t('openOriginal', { title }),
          onClick: event => onOpen({ url: loaded.url, image, opener: event.currentTarget }),
        }, h('img', {
          src: loaded.url,
          alt: title,
          loading: index === 0 ? 'eager' : 'lazy',
          decoding: 'async',
          draggable: false,
          width: image.attachment.width,
          height: image.attachment.height,
        }))
      }
      let credit = null
      if (!loaded.error && loaded.url !== null) {
        if (source === 'search' && domain) {
          const creditProps = {
            className: 'dshp-credit',
            'aria-label': pageUrl ? t('source.aria', { domain }) : t('source.fallbackAria', { title }),
            title: title || domain,
          }
          credit = pageUrl
            ? h('a', { ...creditProps, href: pageUrl, target: '_blank', rel: 'noopener noreferrer' }, h(IconGlobe, { size: 12 }), h('span', null, domain))
            : h('span', creditProps, h(IconGlobe, { size: 12 }), h('span', null, domain))
        } else if (source === 'generate') {
          credit = h('span', { className: 'dshp-credit', 'aria-label': t('ai.aria') }, h(IconSparkle, { size: 12 }), h('span', null, t('ai.label')))
        }
      }
      const imageLoaded = !loaded.error && loaded.url !== null
      const ratio = image.attachment.width / image.attachment.height
      return h('div', { className: 'dshp-figure' },
        h('div', {
          className: 'dshp-frame',
          ...(imageLoaded ? { 'data-loaded': 'true', style: { '--dshp-ratio': String(Number.isFinite(ratio) && ratio > 0 ? ratio : 1.5) } } : {}),
        },
          body,
          credit === null ? null : h('div', { className: 'dshp-scrim', 'aria-hidden': true }),
          credit,
        ),
      )
    }

    function Lightbox({ state, t, onClose }) {
      const closeRef = useRef(null)
      useEffect(() => {
        const opener = state.opener
        const previousOverflow = document.body.style.overflow
        document.body.style.overflow = 'hidden'
        if (closeRef.current && typeof closeRef.current.focus === 'function') closeRef.current.focus()
        const onKeyDown = (event) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            onClose()
          }
        }
        document.addEventListener('keydown', onKeyDown, true)
        return () => {
          document.removeEventListener('keydown', onKeyDown, true)
          document.body.style.overflow = previousOverflow
          if (opener && typeof opener.focus === 'function') {
            try { opener.focus({ preventScroll: true }) } catch { try { opener.focus() } catch {} }
          }
        }
      }, [onClose, state.opener])
      const image = state.image
      const pageUrl = validHttpUrl(image.pageUrl)
      return ReactDOM.createPortal(
        h('div', {
          className: 'dshp-lightbox',
          role: 'dialog',
          'aria-modal': 'true',
          'aria-label': t('lightbox.title'),
          onMouseDown: (event) => { if (event.target === event.currentTarget) onClose() },
        },
        h('div', { className: 'dshp-lightbox-panel' },
          h('button', {
            ref: closeRef,
            type: 'button',
            className: 'dshp-lightbox-close',
            onClick: onClose,
            'aria-label': t('lightbox.close'),
            title: t('lightbox.close'),
          }, h(IconClose, { size: 18 })),
          h('img', { className: 'dshp-lightbox-image', src: state.url, alt: image.title || '', draggable: false }),
          h('div', { className: 'dshp-lightbox-bar' },
            h('span', { className: 'dshp-lightbox-caption' }, image.title || ''),
            pageUrl ? h('a', { className: 'dshp-lightbox-link', href: pageUrl, target: '_blank', rel: 'noopener noreferrer' }, t('lightbox.openSource'), ' ', h(IconExternal, { size: 11 })) : null,
            pageUrl ? null : h('span', { className: 'dshp-lightbox-ai' }, t('lightbox.aiNotice')),
          ),
        ),
        ),
        document.body,
      )
    }

    const ERROR_KEYS = {
      CHAT_PICTURES_NO_IMAGES: 'error.noImages',
      CHAT_PICTURES_SEARCH_FAILED: 'error.searchFailed',
      CHAT_PICTURES_GENERATION_UNAVAILABLE: 'error.generationUnavailable',
      CHAT_PICTURES_GENERATION_FAILED: 'error.generationFailed',
      CHAT_PICTURES_GENERATION_BUDGET: 'error.generationBudget',
      CHAT_PICTURES_INVALID_ARGS: 'error.invalidArgs',
    }

    function errorText(block) {
      if (!Array.isArray(block.content)) return ''
      const text = block.content.filter(part => part && part.type === 'text' && typeof part.text === 'string').map(part => part.text).join('\n').trim()
      return text.length > 480 ? `${text.slice(0, 479)}…` : text
    }

    function ErrorBlock({ t, block }) {
      const code = block && block.error && typeof block.error.code === 'string' ? block.error.code : ''
      const friendly = t(ERROR_KEYS[code] || 'error.generic')
      const detail = errorText(block || {})
      return h('div', { className: 'dshp-inline dshp-inline-error', role: 'alert' },
        h('div', { className: 'dshp-error-line' }, h(IconWarning, { size: 15 }), h('span', null, friendly)),
        detail ? h('div', { className: 'dshp-error-detail', title: t('error.details') }, detail) : null,
      )
    }

    function LoadingBlock({ t, requested, aspect }) {
      const loadingKey = requested === 'search' ? 'loading.search' : requested === 'generate' ? 'loading.generate' : 'loading.auto'
      return h('div', { className: 'dshp-inline', 'data-loading': 'true', role: 'status', 'aria-live': 'polite' },
        h('div', { className: 'dshp-skeleton', 'data-aspect': aspect, 'aria-hidden': true },
          h('span', { className: 'dshp-skeleton-label' }, h('span', { className: 'dshp-spinner', 'aria-hidden': true }), h('span', null, t(loadingKey))),
        ),
      )
    }

    function ChatPicturesView(props) {
      const t = makeTranslator(props.t)
      // The same view serves two owners:
      // - conversation.chat.node (preferred): an always-visible inline figure
      //   outside the collapsible tool/process disclosure;
      // - tool.call.toolview (fallback): the atomic tool view if Chat's own
      //   node definition ever wins dispatch.
      const viaNode = props.node !== undefined && props.node !== null
      const block = viaNode ? (props.node.data || {}) : props.block
      const phase = viaNode ? block.phase : props.phase
      const [lightbox, setLightbox] = useState(null)
      const closeLightbox = useCallback(() => setLightbox(null), [])

      const meta = useMemo(() => phase === 'result' && !block.isError ? parseMeta(block.meta) : null, [phase, block])
      if (phase !== 'result') {
        const rawSource = readArg(block, 'source')
        const requested = rawSource === 'search' || rawSource === 'generate' ? rawSource : 'auto'
        const rawAspect = readArg(block, 'aspect')
        const aspect = rawAspect === 'square' || rawAspect === 'portrait' ? rawAspect : 'landscape'
        return h(React.Fragment, null, h('style', null, CSS), h(LoadingBlock, { t, requested, aspect }))
      }
      if (block.isError) return h(React.Fragment, null, h('style', null, CSS), h(ErrorBlock, { t, block }))
      if (meta === null) return h(React.Fragment, null, h('style', null, CSS), h(ErrorBlock, { t, block: { content: [], error: { code: '' } } }))

      const notice = meta.noticeCode ? t(`notice.${meta.noticeCode}`) : ''
      return h(React.Fragment, null,
        h('style', null, CSS),
        h('figure', { className: 'dshp-inline', 'data-source': meta.source, 'data-count': meta.images.length, 'aria-label': meta.title },
          meta.images.map((image, index) => h(PictureFigure, {
            key: `${image.attachment.attachmentId}:${index}`,
            image,
            index,
            t,
            loadImage: props.loadImage,
            source: meta.source,
            onOpen: setLightbox,
          })),
          notice ? h('div', { className: 'dshp-note', role: 'status' }, h(IconInfo, { size: 13 }), h('span', null, notice)) : null,
        ),
        lightbox ? h(Lightbox, { state: lightbox, t, onClose: closeLightbox }) : null,
      )
    }

    function looksLikePictureMeta(meta) {
      if (meta === null || typeof meta !== 'object' || Array.isArray(meta)) return false
      if (meta.source !== 'search' && meta.source !== 'generate') return false
      if (typeof meta.query !== 'string' || typeof meta.title !== 'string' || typeof meta.provider !== 'string') return false
      if (!Array.isArray(meta.images) || meta.images.length === 0) return false
      return meta.images.some(item => item && typeof item === 'object'
        && item.attachment && typeof item.attachment.attachmentId === 'string')
    }

    function locationIsClosed(location) {
      if (!location) return false
      if (location.kind === 'step') return location.step.status === 'closed' || location.turn.status === 'closed'
      if (location.kind === 'turn') return location.turn.status === 'closed'
      return false
    }

    /**
     * Claim `show_pictures`' durable tool lifecycle from Chat's generic
     * tool-call definition and publish it as a `chat-picture` node at the
     * `turn` group-tree position. That position keeps the figure outside the
     * collapsible "tools called" process disclosure, in its exact transcript
     * position between the assistant's lead-in and follow-up paragraphs.
     */
    function createPicturesNodeDefinition() {
      const activeCallIds = new Set()

      const resultState = (match, previous) => {
        const event = match.event
        return {
          ...(previous || {}),
          phase: 'result',
          callId: String(event.data.message.source.callId),
          seq: event.seq,
          time: event.time,
          content: Array.isArray(event.data.message.content) ? event.data.message.content : [],
          isError: event.data.message.isError === true,
          ...(event.data.error === undefined ? { error: undefined } : { error: event.data.error }),
          meta: event.data.meta,
        }
      }

      const start = (_context, match) => {
        const event = match.event
        if (event.type === 'tool/call') {
          return {
            phase: 'start',
            callId: String(event.data.callId),
            name: event.data.name,
            argsRaw: event.data.arguments,
            turn: event.data.turn,
            step: event.data.step,
            time: event.time,
          }
        }
        if (event.type === 'assistant/live-chunk') {
          const chunk = event.data.chunk
          if (chunk.type === 'tool-call-delta') {
            return {
              phase: 'preparing',
              callId: String(chunk.id),
              name: chunk.name || TOOL_NAME,
              argsRaw: chunk.argumentsDelta || '',
              time: event.time,
            }
          }
          if (chunk.type === 'block-end' && chunk.block && chunk.block.type === 'tool-call') {
            return {
              phase: 'preparing',
              callId: String(chunk.block.id),
              name: chunk.block.name,
              argsRaw: chunk.block.arguments || '',
              time: event.time,
            }
          }
        }
        if (event.type === 'tool/result') return resultState(match, undefined)
        return undefined
      }

      const update = (context, match) => {
        const event = match.event
        const previous = context.state
        if (event.type === 'tool/result') return resultState(match, previous)
        if (event.type === 'tool/call') {
          return {
            ...(previous || {}),
            phase: 'start',
            callId: String(event.data.callId),
            name: event.data.name,
            argsRaw: event.data.arguments,
            turn: event.data.turn,
            step: event.data.step,
            time: event.time,
          }
        }
        if (event.type === 'assistant/live-chunk') {
          const chunk = event.data.chunk
          if (chunk.type === 'tool-call-delta') {
            return {
              ...(previous || { phase: 'preparing', callId: String(chunk.id), name: chunk.name || TOOL_NAME, argsRaw: '', time: event.time }),
              phase: 'preparing',
              name: chunk.name || (previous && previous.name) || TOOL_NAME,
              argsRaw: ((previous && previous.argsRaw) || '') + (chunk.argumentsDelta || ''),
            }
          }
          if (chunk.type === 'block-end' && chunk.block && chunk.block.type === 'tool-call') {
            return {
              ...(previous || { phase: 'preparing', callId: String(chunk.block.id), time: event.time }),
              phase: 'preparing',
              name: chunk.block.name,
              argsRaw: chunk.block.arguments || '',
            }
          }
        }
        return previous
      }

      const match = (event) => {
        if (event.type === 'assistant/live-chunk') {
          const chunk = event.data && event.data.chunk
          if (!chunk) return null
          if (chunk.type === 'tool-call-delta') {
            const id = String(chunk.id)
            if (chunk.name === TOOL_NAME) activeCallIds.add(id)
            return activeCallIds.has(id) ? { id, role: 'start', exclusive: true } : null
          }
          if (chunk.type === 'block-end' && chunk.block && chunk.block.type === 'tool-call') {
            const id = String(chunk.block.id)
            if (chunk.block.name === TOOL_NAME) activeCallIds.add(id)
            return activeCallIds.has(id) ? { id, role: 'start', exclusive: true } : null
          }
          return null
        }
        if (event.type === 'tool/call') {
          if (event.data.name !== TOOL_NAME) return null
          const id = String(event.data.callId)
          activeCallIds.add(id)
          return { id, role: 'start', exclusive: true }
        }
        if (event.type === 'tool/result' && event.surfaceOp === 'append') {
          const id = String(event.data.message.source.callId)
          const known = activeCallIds.has(id)
          if (!known && !looksLikePictureMeta(event.data.meta)) return null
          activeCallIds.delete(id)
          return { id, role: known ? 'update' : 'start', exclusive: true }
        }
        return null
      }

      return {
        kind: 'chat-picture',
        target: 'chat',
        match,
        start,
        update,
        buildViewNode(context) {
          const state = context.state
          if (!state) return null
          const startLocation = context.start ? context.start.location : context.matches[0] && context.matches[0].location
          let data = state
          if (state.phase !== 'result' && locationIsClosed(startLocation)) {
            data = {
              ...state,
              phase: 'result',
              isError: true,
              error: { name: 'Interrupted', code: 'interrupted' },
              content: [],
            }
          }
          const anchorSeq = context.start ? context.start.event.seq : (state.seq || 0)
          return {
            key: context.key,
            kind: 'chat-picture',
            id: context.id,
            target: 'chat',
            anchorSeq,
            location: startLocation || { kind: 'unresolved' },
            visibility: 'visible',
            groupTree: 'turn',
            data,
          }
        },
      }
    }

    return {
      inject: ['slots', 'locale', 'uiConversation'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh: DICT.zh, en: DICT.en }), 'chat-pictures.dictionaries')
        ctx.uiConversation.events.register(createPicturesNodeDefinition())
        ctx.slots.inject('conversation.chat.node', () => ctx.slots.register({
          name: 'conversation.chat.node',
          key: 'chat-picture',
          locale: NS,
        }, ChatPicturesView))
        ctx.slots.inject('tool.call.toolview', () => ctx.slots.register({
          name: 'tool.call.toolview',
          key: TOOL_NAME,
          locale: NS,
        }, ChatPicturesView))
      },
    }
  },
})
