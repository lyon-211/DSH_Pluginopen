/**
 * Selection translator — browser half.
 *
 * Watches the document selection, floats a badge at the bottom-right corner of
 * the selected text, and on hover asks the Host to translate that exact
 * fragment with the Session's own current model.
 *
 * Layout: the badge and its panel render into `shell.overlay`, the frame-wide
 * floating layer, as `position: fixed` elements. The one value that root-scope
 * overlay cannot read — the current Session identity — is published by a
 * second, invisible entry inside `conversation.composer.dock`, which is
 * session-scoped.
 */
window.__ModuleLoader__.load({
  id: 'dsh-hover-translate',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } = React;

    const PACKAGE_NAME = 'dsh-hover-translate';
    const ENDPOINT = 'selectionTranslate/translate';
    const DESCRIPTOR_ID = PACKAGE_NAME + '#' + ENDPOINT;
    const NS = 'selectionTranslator';
    const STORAGE_KEY = 'dsh.selectionTranslator.targetLanguage';
    const FONT_STORAGE_KEY = 'dsh.selectionTranslator.fontSize';
    const BACKGROUND_STORAGE_KEY = 'dsh.selectionTranslator.background';
    const MAX_TEXT = 24000;
    const ICON_SIZE = 26;
    const FONT_MIN = 12;
    const FONT_MAX = 24;
    const FONT_DEFAULT = 13;
    const BACKGROUND_DEFAULT = 'overlay';

    /** Background presets are theme tokens, so they follow light/dark on their own. */
    const BACKGROUND_PRESETS = [
      { id: 'overlay', labelKey: 'bgOverlay', token: 'var(--dsw-alias-bg-overlay)' },
      { id: 'base', labelKey: 'bgBase', token: 'var(--dsw-alias-bg-base)' },
      { id: 'layer1', labelKey: 'bgLayer1', token: 'var(--dsw-alias-bg-layer-1)' },
      { id: 'layer2', labelKey: 'bgLayer2', token: 'var(--dsw-alias-bg-layer-2)' },
    ];

    /** Destination languages offered by the badge panel. */
    const LANGUAGES = [
      ['zh', '中文'],
      ['en', 'EN'],
      ['de', 'DE'],
      ['fr', 'FR'],
      ['ru', 'RU'],
    ];

    const DICT = {
      en: {
        title: 'Translation',
        badge: 'Translate selection',
        loading: 'Translating with this session’s model',
        engine: 'Engine: the model this session is using',
        copy: 'Copy',
        copied: 'Copied',
        close: 'Close',
        retry: 'Retry',
        failed: 'Translation failed',
        language: 'Target language',
        appearance: 'Aa Appearance',
        fontSize: 'Font size',
        background: 'Background',
        decreaseFont: 'Smaller text',
        increaseFont: 'Larger text',
        resetAppearance: 'Reset',
        bgOverlay: 'Default (overlay)',
        bgBase: 'Base',
        bgLayer1: 'Raised surface',
        bgLayer2: 'Nested surface',
      },
      zh: {
        title: '翻译',
        badge: '翻译选中文本',
        loading: '正在用当前会话的模型翻译',
        engine: '引擎：当前会话正在使用的模型',
        copy: '复制',
        copied: '已复制',
        close: '关闭',
        retry: '重试',
        failed: '翻译失败',
        language: '目标语言',
        appearance: 'Aa 外观',
        fontSize: '字号',
        background: '背景',
        decreaseFont: '减小字号',
        increaseFont: '增大字号',
        resetAppearance: '重置',
        bgOverlay: '默认（浮层）',
        bgBase: '底色',
        bgLayer1: '一级表面',
        bgLayer2: '二级表面',
      },
    };

    // ---------------------------------------------------------------- contract

    /** Lossless JSON passthrough codec; mirrors ./descriptor.js. */
    function passthroughCodec(typeSymbol, jsonSchema) {
      const schema = {
        parse(value) {
          return value;
        },
        safeParse(value) {
          return { success: true, data: value };
        },
        optional() {
          return schema;
        },
        nonoptional() {
          return schema;
        },
        readonly() {
          return schema;
        },
      };
      return { mode: 'strict', typeSymbol, create: () => schema, jsonSchema };
    }

    const REQUEST_SCHEMA = {
      type: 'object',
      properties: {
        text: { type: 'string' },
        targetLanguage: { type: 'string', enum: LANGUAGES.map((entry) => entry[0]) },
        sessionId: { type: 'string' },
      },
      required: ['text'],
      additionalProperties: true,
    };
    const TEXT_SCHEMA = {
      parse(value) {
        return value;
      },
      safeParse(value) {
        return { success: true, data: value };
      },
      optional() {
        return this;
      },
      nonoptional() {
        return this;
      },
    };

    const TYPERT_REMOTE = {
      package: PACKAGE_NAME,
      descriptors: [{
        id: DESCRIPTOR_ID,
        service: 'selectionTranslate',
        namespace: 'selectionTranslate',
        method: 'translate',
        description: "Translate one displayed fragment with the Session's own current model.",
        invocation: { kind: 'direct' },
        parameters: [{
          name: 'request',
          wire: 'request',
          description: 'selected text, destination language and the requesting Session.',
          source: 'json',
          codec: passthroughCodec(PACKAGE_NAME + '#TranslationRequest', REQUEST_SCHEMA),
          strictCodec: passthroughCodec(PACKAGE_NAME + '#TranslationRequest', REQUEST_SCHEMA),
        }],
        cancellation: { parameter: 'signal' },
        result: {
          mode: 'strict',
          typeSymbol: PACKAGE_NAME + '#TranslatedText',
          create: () => TEXT_SCHEMA,
          description: 'translated plain text.',
          jsonSchema: { type: 'string' },
        },
      }],
    };

    // ------------------------------------------------------------------ state

    /** Identity of the Session whose composer is mounted; read at hover time. */
    const runtime = { sessionId: undefined };

    function readLanguage() {
      try {
        const stored = window.localStorage.getItem(STORAGE_KEY);
        if (LANGUAGES.some((entry) => entry[0] === stored)) return stored;
      } catch {
        /* storage can be unavailable; the default still works */
      }
      return 'zh';
    }

    function writeLanguage(value) {
      try {
        window.localStorage.setItem(STORAGE_KEY, value);
      } catch {
        /* a read-only browser keeps the in-memory choice */
      }
    }

    function readFontSize() {
      try {
        const raw = window.localStorage.getItem(FONT_STORAGE_KEY);
        if (raw === null) return FONT_DEFAULT;
        const value = Number(raw);
        if (!Number.isFinite(value)) return FONT_DEFAULT;
        return Math.min(FONT_MAX, Math.max(FONT_MIN, Math.round(value)));
      } catch {
        return FONT_DEFAULT;
      }
    }

    function writeFontSize(value) {
      try {
        window.localStorage.setItem(FONT_STORAGE_KEY, String(value));
      } catch {
        /* a read-only browser keeps the in-memory choice */
      }
    }

    function readBackground() {
      try {
        const stored = window.localStorage.getItem(BACKGROUND_STORAGE_KEY);
        if (BACKGROUND_PRESETS.some((preset) => preset.id === stored)) return stored;
      } catch {
        /* fall back to the default overlay token */
      }
      return BACKGROUND_DEFAULT;
    }

    function writeBackground(value) {
      try {
        window.localStorage.setItem(BACKGROUND_STORAGE_KEY, value);
      } catch {
        /* a read-only browser keeps the in-memory choice */
      }
    }

    function backgroundToken(id) {
      const preset = BACKGROUND_PRESETS.find((entry) => entry.id === id) ?? BACKGROUND_PRESETS[0];
      return preset.token;
    }

    function elementOf(node) {
      if (node === null || node === undefined) return null;
      if (node.nodeType === 1) return node;
      return node.parentElement ?? null;
    }

    function isEditable(node) {
      const element = elementOf(node);
      if (element === null) return false;
      const tag = element.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
      return element.closest('[contenteditable=""],[contenteditable="true"],input,textarea,[role="textbox"]') !== null;
    }

    /**
     * Read the current selection when it is conversational text worth offering.
     * @returns `{ text, x, y }` for the badge anchor, or null.
     */
    function readSelection() {
      const selection = typeof window.getSelection === 'function' ? window.getSelection() : null;
      if (selection === null || selection === undefined) return null;
      if (selection.isCollapsed === true || selection.rangeCount === 0) return null;
      const text = selection.toString().trim();
      if (text === '') return null;
      const range = selection.getRangeAt(0);
      if (isEditable(range.commonAncestorContainer) || isEditable(range.startContainer) || isEditable(range.endContainer)) {
        return null;
      }
      const container = elementOf(range.commonAncestorContainer);
      if (container === null) return null;
      if (container.closest('[data-dsh-selection-translator]') !== null) return null;
      // Restrict to the main content column when the shell exposes that
      // landmark, so sidebar titles and chrome never grow the badge.
      const main = document.querySelector('main');
      if (main !== null && !main.contains(container)) return null;
      const rects = [];
      const list = typeof range.getClientRects === 'function' ? range.getClientRects() : [];
      for (let index = 0; index < list.length; index += 1) {
        const rect = list[index];
        if (rect.width >= 1 && rect.height >= 1) rects.push(rect);
      }
      if (rects.length === 0) {
        const rect = range.getBoundingClientRect();
        if (rect.width < 1 || rect.height < 1) return null;
        rects.push(rect);
      }
      const last = rects[rects.length - 1];
      return { text, x: last.right, y: last.bottom };
    }

    function iconBox(target, viewport) {
      const left = target.x + 4 + ICON_SIZE <= viewport.width - 8
        ? target.x + 4
        : Math.max(8, target.x - ICON_SIZE - 4);
      const top = target.y + 4 + ICON_SIZE <= viewport.height - 8
        ? target.y + 4
        : Math.max(8, target.y - ICON_SIZE - 4);
      return { left, top };
    }

    function messageOf(error) {
      if (error === null || error === undefined) return '';
      if (typeof error === 'string') return error;
      if (typeof error.message === 'string' && error.message !== '') return error.message;
      if (typeof error.code === 'string' && error.code !== '') return error.code;
      return String(error);
    }

    // -------------------------------------------------------------- components

    const OVERLAY_CSS = [
      '@keyframes dsh-st-pulse{0%,100%{opacity:.3}50%{opacity:1}}',
      '.dsh-st-dots span{display:inline-block;width:4px;height:4px;margin-right:3px;border-radius:50%;',
      'background:var(--dsw-alias-brand-primary);animation:dsh-st-pulse 1.15s ease-in-out infinite}',
      '.dsh-st-dots span:nth-child(2){animation-delay:.18s}',
      '.dsh-st-dots span:nth-child(3){animation-delay:.36s}',
      '.dsh-st-scroll{overflow:auto;white-space:pre-wrap;word-break:break-word;max-height:42vh}',
      '.dsh-st-chip{border:1px solid transparent;background:transparent;cursor:pointer;border-radius:5px;',
      'font-size:11px;line-height:1.6;padding:1px 6px;color:var(--dsw-alias-label-secondary)}',
      '.dsh-st-chip:hover{border-color:var(--dsw-alias-border-l1);color:var(--dsw-alias-label-primary)}',
      '.dsh-st-chip:disabled{opacity:.35;cursor:default}',
      '.dsh-st-chip:disabled:hover{border-color:transparent;color:var(--dsw-alias-label-secondary)}',
    ].join('');

    function glyph() {
      return h('svg', {
        width: 15,
        height: 15,
        viewBox: '0 0 16 16',
        'aria-hidden': true,
        focusable: false,
      },
      h('circle', {
        cx: 8,
        cy: 8,
        r: 6.3,
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.4,
      }),
      h('path', {
        d: 'M5.1 10.4 8 4.1l2.9 6.3M6.2 8.7h3.6',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.4,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
      }));
    }

    /** Publishes the mounted Session identity for the frame-wide overlay. */
    function SessionProbe(props) {
      const id = typeof props.sessionId === 'string'
        ? props.sessionId
        : (props.session !== null && props.session !== undefined ? props.session.id : undefined);
      useEffect(() => {
        if (typeof id !== 'string' || id === '') return undefined;
        runtime.sessionId = id;
        return () => {
          if (runtime.sessionId === id) runtime.sessionId = undefined;
        };
      }, [id]);
      return null;
    }

    /** The floating badge and its translation panel. */
    function SelectionOverlay(props) {
      const t = typeof props.t === 'function' ? props.t : (key) => DICT.en[key] ?? key;
      const translate = props.translateSelection;
      const [target, setTarget] = useState(null);
      const [panel, setPanel] = useState(null);
      const [language, setLanguage] = useState(readLanguage);
      const [fontSize, setFontSize] = useState(readFontSize);
      const [background, setBackground] = useState(readBackground);
      const [appearanceOpen, setAppearanceOpen] = useState(false);
      const [size, setSize] = useState({ width: 0, height: 0 });
      const [viewport, setViewport] = useState(() => ({
        width: window.innerWidth,
        height: window.innerHeight,
      }));
      const [copied, setCopied] = useState(false);
      const abortRef = useRef(null);
      const timerRef = useRef(0);
      const panelRef = useRef(null);

      // Track the selection and the viewport.
      useEffect(() => {
        let frame = 0;
        const sync = () => {
          frame = 0;
          const next = readSelection();
          setTarget((current) => {
            if (next === null) return current === null ? current : null;
            if (current !== null && current.text === next.text
              && Math.abs(current.x - next.x) < 0.5 && Math.abs(current.y - next.y) < 0.5) return current;
            return next;
          });
          setPanel((current) => {
            if (current === null || next === null) return current;
            // A genuinely new selection retires the previous translation.
            return current.text === next.text ? current : null;
          });
        };
        const schedule = () => {
          if (frame !== 0) return;
          frame = window.requestAnimationFrame(sync);
        };
        const onResize = () => setViewport({ width: window.innerWidth, height: window.innerHeight });
        document.addEventListener('selectionchange', schedule);
        document.addEventListener('mouseup', schedule, true);
        document.addEventListener('keyup', schedule, true);
        document.addEventListener('scroll', schedule, true);
        window.addEventListener('resize', onResize);
        return () => {
          if (frame !== 0) window.cancelAnimationFrame(frame);
          document.removeEventListener('selectionchange', schedule);
          document.removeEventListener('mouseup', schedule, true);
          document.removeEventListener('keyup', schedule, true);
          document.removeEventListener('scroll', schedule, true);
          window.removeEventListener('resize', onResize);
        };
      }, []);

      // Release work owned by this component.
      useEffect(() => () => {
        if (abortRef.current !== null) abortRef.current.abort();
        if (timerRef.current !== 0) window.clearTimeout(timerRef.current);
      }, []);

      // Escape and outside pointers close the panel.
      useEffect(() => {
        if (panel === null) return undefined;
        const onKey = (event) => {
          if (event.key === 'Escape') setPanel(null);
        };
        const onDown = (event) => {
          if (panelRef.current !== null && panelRef.current.contains(event.target)) return;
          setPanel(null);
        };
        document.addEventListener('keydown', onKey, true);
        document.addEventListener('mousedown', onDown, true);
        return () => {
          document.removeEventListener('keydown', onKey, true);
          document.removeEventListener('mousedown', onDown, true);
        };
      }, [panel]);

      // Refine the placement from the measured panel, not an estimate.
      useLayoutEffect(() => {
        const node = panelRef.current;
        if (node === null) return;
        const rect = node.getBoundingClientRect();
        if (Math.abs(rect.height - size.height) > 0.5 || Math.abs(rect.width - size.width) > 0.5) {
          setSize({ width: rect.width, height: rect.height });
        }
      }, [panel, size, fontSize, background, appearanceOpen]);

      const cancelClose = useCallback(() => {
        if (timerRef.current !== 0) {
          window.clearTimeout(timerRef.current);
          timerRef.current = 0;
        }
      }, []);

      const scheduleClose = useCallback(() => {
        cancelClose();
        timerRef.current = window.setTimeout(() => {
          timerRef.current = 0;
          setPanel(null);
        }, 260);
      }, [cancelClose]);

      const changeFontSize = useCallback((next) => {
        const value = Math.min(FONT_MAX, Math.max(FONT_MIN, Math.round(next)));
        setFontSize(value);
        writeFontSize(value);
      }, []);

      const chooseBackground = useCallback((next) => {
        if (!BACKGROUND_PRESETS.some((preset) => preset.id === next)) return;
        setBackground(next);
        writeBackground(next);
      }, []);

      const resetAppearance = useCallback(() => {
        setFontSize(FONT_DEFAULT);
        writeFontSize(FONT_DEFAULT);
        setBackground(BACKGROUND_DEFAULT);
        writeBackground(BACKGROUND_DEFAULT);
      }, []);

      const start = useCallback((text, lang, anchor) => {
        if (typeof translate !== 'function') return;
        if (abortRef.current !== null) abortRef.current.abort();
        const controller = new AbortController();
        abortRef.current = controller;
        setCopied(false);
        setSize({ width: 0, height: 0 });
        setPanel({ text, language: lang, anchor, status: 'loading', result: '', error: '' });
        const request = { text: text.slice(0, MAX_TEXT), targetLanguage: lang, sessionId: runtime.sessionId };
        Promise.resolve()
          .then(() => translate(request, controller.signal))
          .then((value) => {
            if (controller.signal.aborted) return;
            setPanel((current) => (current === null ? current : {
              ...current,
              status: 'done',
              result: typeof value === 'string' ? value : String(value ?? ''),
            }));
          }, (error) => {
            if (controller.signal.aborted) return;
            setPanel((current) => (current === null ? current : {
              ...current,
              status: 'error',
              error: messageOf(error) || t('failed'),
            }));
          });
      }, [t, translate]);

      const chooseLanguage = useCallback((value) => {
        setLanguage(value);
        writeLanguage(value);
        setPanel((current) => {
          if (current === null) return current;
          start(current.text, value, current.anchor);
          return current;
        });
      }, [start]);

      const copy = useCallback(() => {
        const text = panel !== null && panel.status === 'done' ? panel.result : '';
        if (text === '') return;
        try {
          const clipboard = navigator.clipboard;
          if (clipboard !== undefined && typeof clipboard.writeText === 'function') {
            clipboard.writeText(text).then(() => setCopied(true), () => {});
          }
        } catch {
          /* clipboard is best effort */
        }
      }, [panel]);

      const nodes = [h('style', { key: 'css', dangerouslySetInnerHTML: { __html: OVERLAY_CSS } })];

      if (target !== null) {
        const box = iconBox(target, viewport);
        nodes.push(h('button', {
          key: 'badge',
          type: 'button',
          'data-dsh-selection-translator': '',
          'aria-label': t('badge'),
          title: t('badge'),
          onMouseDown: (event) => event.preventDefault(),
          onClick: () => {
            setAppearanceOpen(false);
            start(target.text, language, box);
          },
          onMouseEnter: () => {
            cancelClose();
            if (panel === null) {
              setAppearanceOpen(false);
              start(target.text, language, box);
            }
          },
          onMouseLeave: scheduleClose,
          style: {
            position: 'fixed',
            left: box.left,
            top: box.top,
            width: ICON_SIZE,
            height: ICON_SIZE,
            padding: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            lineHeight: 0,
            pointerEvents: 'auto',
            cursor: 'pointer',
            zIndex: 61,
            borderRadius: 8,
            border: 'none',
            background: 'var(--dsw-alias-brand-primary)',
            color: 'var(--dsw-alias-bg-base)',
            boxShadow: '0 0 0 2px var(--dsw-alias-bg-base), 0 3px 10px rgba(0,0,0,.32)',
            transition: 'transform .12s ease',
          },
        }, glyph()));
      }

      if (panel !== null) {
        const width = Math.min(420, Math.max(240, viewport.width - 32));
        const gap = 8;
        const below = panel.anchor.top + ICON_SIZE + gap;
        const fitsBelow = size.height === 0
          ? below + 260 <= viewport.height
          : below + size.height <= viewport.height - 12;
        const top = fitsBelow ? below : Math.max(12, panel.anchor.top - size.height - gap);
        const left = Math.max(12, Math.min(panel.anchor.left, viewport.width - width - 12));

        const header = h('div', {
          key: 'header',
          style: { display: 'flex', alignItems: 'center', gap: 8, justifyContent: 'space-between' },
        },
        h('span', {
          style: {
            fontSize: 11,
            fontWeight: 600,
            letterSpacing: '.04em',
            textTransform: 'uppercase',
            color: 'var(--dsw-alias-label-secondary)',
            whiteSpace: 'nowrap',
          },
        }, t('title')),
        h('div', {
          role: 'group',
          'aria-label': t('language'),
          style: { display: 'flex', alignItems: 'center', gap: 1 },
        }, LANGUAGES.map(([id, label]) => h('button', {
          key: id,
          type: 'button',
          'aria-pressed': id === language,
          onMouseDown: (event) => event.preventDefault(),
          onClick: () => chooseLanguage(id),
          className: 'dsh-st-chip',
          style: id === language ? {
            fontWeight: 600,
            color: 'var(--dsw-alias-label-primary)',
            borderColor: 'var(--dsw-alias-border-l2)',
          } : undefined,
        }, label))),
        panel.status === 'done' ? h('button', {
          key: 'copy',
          type: 'button',
          onMouseDown: (event) => event.preventDefault(),
          onClick: copy,
          className: 'dsh-st-chip',
          style: { whiteSpace: 'nowrap' },
        }, copied ? t('copied') : t('copy')) : null,
        h('button', {
          key: 'close',
          type: 'button',
          'aria-label': t('close'),
          title: t('close'),
          onMouseDown: (event) => event.preventDefault(),
          onClick: () => setPanel(null),
          className: 'dsh-st-chip',
          style: { fontSize: 13, padding: '0 4px' },
        }, '×'));

        let body;
        if (panel.status === 'loading') {
          body = h('div', {
            key: 'body',
            style: {
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              color: 'var(--dsw-alias-label-secondary)',
              fontSize: 12,
            },
          },
          h('span', { className: 'dsh-st-dots', 'aria-hidden': true }, h('span'), h('span'), h('span')),
          h('span', null, t('loading') + '…'));
        } else if (panel.status === 'error') {
          body = h('div', {
            key: 'body',
            style: { display: 'flex', flexDirection: 'column', gap: 6 },
          },
          h('div', {
            role: 'alert',
            style: { color: 'var(--dsw-alias-state-error-primary)', fontSize: 12, wordBreak: 'break-word' },
          }, panel.error === '' ? t('failed') : panel.error),
          h('button', {
            type: 'button',
            onMouseDown: (event) => event.preventDefault(),
            onClick: () => start(panel.text, panel.language, panel.anchor),
            className: 'dsh-st-chip',
            style: {
              alignSelf: 'flex-start',
              borderColor: 'var(--dsw-alias-border-l1)',
              color: 'var(--dsw-alias-label-primary)',
            },
          }, t('retry')));
        } else {
          body = h('div', {
            key: 'body',
            className: 'dsh-st-scroll',
            style: { fontSize, lineHeight: 1.55, color: 'var(--dsw-alias-label-primary)' },
          }, panel.result);
        }

        const atDefaultAppearance = fontSize === FONT_DEFAULT && background === BACKGROUND_DEFAULT;
        const appearance = appearanceOpen ? h('div', {
          key: 'appearance',
          role: 'group',
          'aria-label': t('appearance'),
          style: {
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
            paddingTop: 7,
            borderTop: '1px solid var(--dsw-alias-border-l1)',
          },
        },
        h('div', {
          key: 'font-row',
          style: { display: 'flex', alignItems: 'center', gap: 4 },
        },
        h('span', {
          style: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)', marginRight: 'auto' },
        }, t('fontSize')),
        h('button', {
          type: 'button',
          className: 'dsh-st-chip',
          'aria-label': t('decreaseFont'),
          title: t('decreaseFont'),
          disabled: fontSize <= FONT_MIN,
          onMouseDown: (event) => event.preventDefault(),
          onClick: () => changeFontSize(fontSize - 1),
          style: { fontSize: 12, padding: '0 7px' },
        }, 'A−'),
        h('span', {
          'aria-live': 'polite',
          style: {
            minWidth: 36,
            textAlign: 'center',
            fontSize: 11,
            fontVariantNumeric: 'tabular-nums',
            color: 'var(--dsw-alias-label-primary)',
          },
        }, fontSize + 'px'),
        h('button', {
          type: 'button',
          className: 'dsh-st-chip',
          'aria-label': t('increaseFont'),
          title: t('increaseFont'),
          disabled: fontSize >= FONT_MAX,
          onMouseDown: (event) => event.preventDefault(),
          onClick: () => changeFontSize(fontSize + 1),
          style: { fontSize: 12, padding: '0 7px' },
        }, 'A+')),
        h('div', {
          key: 'background-row',
          style: { display: 'flex', alignItems: 'center', gap: 4 },
        },
        h('span', {
          style: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)', marginRight: 'auto' },
        }, t('background')),
        BACKGROUND_PRESETS.map((preset) => h('button', {
          key: preset.id,
          type: 'button',
          title: t(preset.labelKey),
          'aria-label': t(preset.labelKey),
          'aria-pressed': background === preset.id,
          onMouseDown: (event) => event.preventDefault(),
          onClick: () => chooseBackground(preset.id),
          style: {
            width: 18,
            height: 18,
            padding: 0,
            borderRadius: 5,
            cursor: 'pointer',
            background: preset.token,
            border: background === preset.id
              ? '2px solid var(--dsw-alias-brand-primary)'
              : '1px solid var(--dsw-alias-border-l2)',
          },
        })),
        h('button', {
          type: 'button',
          className: 'dsh-st-chip',
          disabled: atDefaultAppearance,
          onMouseDown: (event) => event.preventDefault(),
          onClick: resetAppearance,
          style: { marginLeft: 4 },
        }, t('resetAppearance')))) : null;

        const footer = h('div', {
          key: 'footer',
          style: { display: 'flex', alignItems: 'center', gap: 8, justifyContent: 'space-between' },
        },
        h('span', {
          style: {
            flex: '1 1 auto',
            minWidth: 0,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
            fontSize: 10.5,
            color: 'var(--dsw-alias-label-secondary)',
            opacity: .85,
          },
        }, t('engine')),
        h('button', {
          key: 'appearance-toggle',
          type: 'button',
          className: 'dsh-st-chip',
          'aria-expanded': appearanceOpen,
          'aria-label': t('appearance'),
          onMouseDown: (event) => event.preventDefault(),
          onClick: () => setAppearanceOpen((open) => !open),
          style: appearanceOpen
            ? {
              borderColor: 'var(--dsw-alias-border-l2)',
              color: 'var(--dsw-alias-label-primary)',
              whiteSpace: 'nowrap',
            }
            : { whiteSpace: 'nowrap' },
        }, t('appearance')));

        nodes.push(h('div', {
          key: 'panel',
          ref: panelRef,
          role: 'dialog',
          'aria-label': t('title'),
          'data-dsh-selection-translator': '',
          onMouseDown: (event) => event.preventDefault(),
          onMouseEnter: cancelClose,
          onMouseLeave: scheduleClose,
          style: {
            position: 'fixed',
            left,
            top,
            width,
            zIndex: 62,
            pointerEvents: 'auto',
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
            padding: '9px 11px 10px',
            borderRadius: 10,
            border: '1px solid var(--dsw-alias-border-l1)',
            background: backgroundToken(background),
            color: 'var(--dsw-alias-label-primary)',
            boxShadow: '0 12px 32px rgba(0,0,0,.28)',
          },
        },
        header,
        body,
        appearance,
        footer));
      }

      return h(Fragment, null, nodes);
    }

    // ------------------------------------------------------------------- mount

    async function apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, { zh: DICT.zh, en: DICT.en }), 'hover-translate.dictionaries');

      const unmountRemote = await ctx.remote.$mount(TYPERT_REMOTE);
      const ui = ctx.inject(['remote.selectionTranslate'], (scope) => {
        const translateSelection = async (request, signal) => {
          const result = await scope.remote.selectionTranslate.translate(request, signal);
          if (result === null || result === undefined || result.ok !== true) {
            const error = result === null || result === undefined ? undefined : result.error;
            throw new Error(messageOf(error) || 'Translation failed');
          }
          return result.value;
        };
        scope.slots.inject('shell.overlay', () => scope.slots.register({
          name: 'shell.overlay',
          id: 'hover-translate',
          order: 60,
          label: 'Hover translate',
          locale: NS,
          inject: () => ({ translateSelection }),
        }, SelectionOverlay));
        scope.slots.inject('conversation.composer.dock', () => scope.slots.register({
          name: 'conversation.composer.dock',
          id: 'hover-translate-session',
          order: 0,
          label: 'Hover translate session',
        }, SessionProbe));
      });
      try {
        await ui;
      } catch (error) {
        await ui.dispose();
        await unmountRemote();
        throw error;
      }
      return async () => {
        await ui.dispose();
        await unmountRemote();
      };
    }

    return { inject: ['remote', 'slots', 'locale'], apply };
  },
});
