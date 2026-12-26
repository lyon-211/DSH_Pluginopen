# dsh-hover-translate

**Select → hover → read.** Select any text in a DeepSeek Harness conversation,
and a small badge appears at the bottom-right corner of the selection. Hover it
and the fragment is translated — by the model the Session is already using.

- **No shortcut to memorise, no context menu.** The gesture is the selection itself.
- **Five destination languages** — 中文 / English / Deutsch / Français / Русский —
  switchable from the panel and remembered per browser.
- **The Session's own model** does the work. No fixed model id, no extra API key,
  no third-party translation vendor.

Requires DeepSeek Harness 0.2.1 or newer with the Web UI (the desktop app or
`dsh web` in a browser).

## Usage

1. Select text in the conversation (any length up to 24 000 characters).
2. A brand-coloured globe/`A` badge appears just below the end of the selection.
3. Hover it (or click it) — a panel opens and the translation starts.
4. Pick a destination language from the five chips; changing it re-translates
   immediately.
5. Open **Aa Appearance** in the panel footer to adjust the translation text
   size (12–24 px, 1 px steps) and pick one of four theme-token backgrounds;
   both choices are remembered in this browser.
6. Leave both the badge and the panel to dismiss it, or press `Esc`. The panel
   also offers **Copy**.

Selections inside inputs, text editors, and the badge's own panel are ignored,
and when the shell exposes a `<main>` landmark only the main column is
considered — sidebar titles never grow a badge.

> **中文**：在对话里选中任意文本，选区右下角出现小徽标，鼠标悬停即用**当前会话
> 正在使用的模型**翻译成中文 / 英文 / 德文 / 法文 / 俄文。语言在面板里点选并
> 记住，切换会立刻重译。面板底部「Aa 外观」可调译文正文大小（12–24px）和
> 四种跟随主题的背景预设；移开鼠标或按 `Esc` 收起。

## Installation

This plugin is distributed through **GitHub and npm only** — it is not listed in
the plugin market.

- **npm**: install the package `dsh-hover-translate` by name in DSH, or from
  [npmjs.com/package/dsh-hover-translate](https://www.npmjs.com/package/dsh-hover-translate).
- **GitHub**: clone or download
  [this repository](https://github.com/lyon-211/DSH_Pluginopen) and install
  `packages/dsh-hover-translate` through the plugin manager's
  install-from-directory action; the profile links the directory, so edits are
  picked up on the next load.

> **中文**：本插件只通过 GitHub 和 npm 发布，**尚未在插件市场上架**。可以在 DSH
> 中按包名 `dsh-hover-translate` 安装 npm 版本，或从 GitHub 仓库的
> `packages/dsh-hover-translate` 目录以本地插件方式安装。

## Which model translates

The Host resolves the route in this order and uses the first one that answers:

1. the Session's latest model request (`provider` + `model`);
2. the Session Agent's own options;
3. the deployment's default model selection.

It then makes one one-shot streaming call on exactly that route, with a system
prompt that asks for the translation only — Markdown, code blocks, inline code,
URLs, paths and code identifiers stay untouched. `reasoningEffort` is requested
as `off` and silently dropped when the model does not advertise it.

If you switch models mid-session, the next translation follows the switch.

## Privacy

The selected fragment is sent to the model provider configured for the current
Session — the same provider the conversation itself is already talking to.
Nothing else leaves the page:

- no telemetry, no analytics, no third-party service;
- the translation is kept in component memory only (not written to the Session
  log, not persisted);
- the only stored values are the destination language, the translation text
  size and the background preset, in
  `localStorage['dsh.selectionTranslator.targetLanguage']`,
  `localStorage['dsh.selectionTranslator.fontSize']` and
  `localStorage['dsh.selectionTranslator.background']`.

## How it is built

A DSH bundle has two halves; this one uses both.

| File | Role |
| --- | --- |
| `index.js` | Host half: the `selectionTranslate` service, the `selectionTranslate/translate` Remote endpoint, and the `translate_text` agent tool. |
| `descriptor.js` | The endpoint contract shared by both halves: descriptor, codecs, language table. |
| `typert.host.js` | Hand-authored strict reflection so the Gateway knows the endpoint. |
| `client.js` | Browser half: selection tracking, the floating badge, the panel. Registered into `shell.overlay`; the current Session id is published by an invisible entry in `conversation.composer.dock`. |
| `cordis.patch.yml` | Inserts the one Host row. Nothing shipped is overridden. |

The same operation answers two callers — the badge calls the Remote endpoint, and
the agent calls the `translate_text` tool — with no duplicated logic.

## Development

```sh
npm run check        # syntax + contract invariants
npm pack --dry-run   # confirm the published file list
```

`scripts/check-contract.mjs` encodes the invariants the loader relies on. Two of
them bite easily:

- **The package name lives in five places**: `package.json`, the patch row in
  `cordis.patch.yml`, `PACKAGE_NAME` in `descriptor.js` and in `client.js`, and
  the client module id. The loader resolves rows by package name, the Typert
  manifest must be owned by the package that exports it, and the client module
  table is keyed by that same id.
- **The Typert manifest is imported once per package name per host process** and
  that verdict never expires. A manifest fix — like a descriptor parameter
  missing its `wire` field — only takes effect after the host restarts. The same
  applies when replacing an already-installed bundle, because a changed
  JavaScript module generation is only loaded on restart.

## License

MIT © 2026 Skizzen — see [LICENSE](LICENSE).
